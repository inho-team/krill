import { expect, test, type Page } from '@playwright/test'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

// 실제 서버 + 적합성 시험 기기의 orca. 시험 워크트리에서만 터미널을 만든다.
test.skip(!process.env.PITTER_E2E_HOST, 'PITTER_E2E_HOST가 없으면 건너뛴다')
test.describe.configure({ mode: 'serial' })

// Windows 기기는 PowerShell이라 stty·seq가 없다.
const windows = process.env.PITTER_E2E_WINDOWS === '1'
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
  const wt = page.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first()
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
  // 같은 터미널 탭을 자동으로 열고 스냅샷도 복원해야 한다.
  await expect(page.locator('[data-terminal]')).toHaveAttribute('data-terminal', id!, { timeout: 20000 })
  await expect(screenText(page)).toContainText('restore-42', { timeout: 15_000 })
})

test('large output does not freeze the screen', async ({ page }) => {
  test.setTimeout(120_000)
  await openScratchTerminal(page)
  await run(page, windows ? '1..200000; "done-$(20+22)"' : 'seq 1 300000 && echo done-$((20+22))')
  // 출력이 끝난 뒤에 친다. 출력 중에 미리 친 입력은 셸 설정에 따라 버려질 수 있다(B1a 결과 문서 남은 위험).
  await expect(screenText(page)).toContainText('done-42', { timeout: 60_000 })
  await expect(screenText(page)).toContainText(windows ? '200000' : '300000')
  await run(page, 'echo after-$((40+2))')
  await expect(screenText(page)).toContainText('after-42', { timeout: 90_000 })
  // 화면이 멈추지 않았는지: 탭 행 버튼이 바로 반응한다.
  await page.getByRole('button', { name: 'New tab', exact: true }).click({ timeout: 2_000 })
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

test('중첩 분할을 새로고침하면 선택한 칸과 분할 방향이 유지된다', async ({ page }) => {
  await openScratchTerminal(page)
  const panes = page.locator('[data-pane]')
  await page.locator('[data-tab][data-active="true"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split right' }).click()
  await expect(panes).toHaveCount(2)
  await panes.first().locator('textarea').focus()
  await page.locator('[data-tab][data-active="true"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split down' }).click()
  await expect(panes).toHaveCount(3)
  const selected = page.locator('[data-pane][data-selected=true] [data-terminal]')
  const id = await selected.getAttribute('data-terminal')
  await expect(page.locator('[data-terminal]')).toHaveCount(3)
  await page.reload()
  await expect(panes).toHaveCount(3, { timeout: 20000 })
  await expect(selected).toHaveAttribute('data-terminal', id!)
  const [first, right, bottom] = await Promise.all([0, 1, 2].map((i) => panes.nth(i).boundingBox()))
  expect(bottom!.x).toBeCloseTo(first!.x, 0)
  expect(bottom!.y).toBeGreaterThan(first!.y)
  expect(right!.x).toBeGreaterThan(first!.x)
  expect(right!.height).toBeGreaterThan(first!.height)
})

test('여러 줄을 붙여넣고 대체 화면에서 돌아온다', async ({ page }) => {
  test.skip(windows, 'POSIX 셸에서 대체 화면을 확인한다.')
  await openScratchTerminal(page)
  await run(page, 'echo start-$((2+3))')
  await expect(screenText(page)).toContainText('start-5')
  const textarea = page.locator('.xterm textarea').last()
  await textarea.evaluate((el) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'echo first-$((4+5))\necho second-$((10+2))')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await expect(screenText(page)).toContainText('second-$((10+2))')
  await page.keyboard.press('Enter')
  await expect(screenText(page)).toContainText('first-9')
  await expect(screenText(page)).toContainText('second-12')
  await run(page, "printf '\\033[?1049h\\033[Halt-%d' 42; sleep 2; printf '\\033[?1049l'")
  await expect(screenText(page)).toContainText('alt-42')
  await expect(screenText(page)).not.toContainText('second-12')
  await expect(screenText(page)).toContainText('second-12')
})

test('확정 전 한글 조합은 보내지 않고 확정된 글만 한 번 보낸다', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium의 입력기 조합 이벤트를 사용한다.')
  await openScratchTerminal(page)
  const session = await page.context().newCDPSession(page)
  await page.locator('.xterm').last().click()
  await page.keyboard.type('echo ')
  for (const text of ['ㅎ', '하', '한', '한ㄱ', '한그', '한글']) {
    await session.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  }
  await session.send('Input.insertText', { text: '한글' })
  await page.keyboard.type('-$((60+3))')
  await page.keyboard.press('Enter')
  await expect(screenText(page)).toContainText('한글-63')
  const text = await screenText(page).innerText()
  expect(text.split('한글-63')).toHaveLength(2)
  expect(text).not.toContain('한글한글')
})

test('웹 주소는 일반 클릭으로 열리지 않고 보조키를 누르면 한 번 열린다', async ({ page }) => {
  await openScratchTerminal(page)
  await page.evaluate(() => {
    window.open = (url) => {
      document.body.dataset.link = (document.body.dataset.link ?? '') + String(url)
      return null
    }
  })
  await run(page, windows ? 'Clear-Host; "https://example.org/path"' : 'clear; echo https://example.org/path')
  const row = page
    .locator('.xterm-rows > div')
    .filter({ hasText: /^https:\/\/example[.]org\/path\s*$/ })
    .first()
  await expect(row).toBeVisible()
  const screen = page.locator('.xterm-screen').last()
  const box = (await row.boundingBox())!
  const pos = { x: 52, y: box.y - (await screen.boundingBox())!.y + box.height / 2 }
  await screen.hover({ position: pos })
  await screen.click({ position: pos })
  await expect(page.locator('body')).not.toHaveAttribute('data-link', /.+/)
  await screen.click({
    position: pos,
    modifiers: [(await page.evaluate(() => navigator.platform.startsWith('Mac'))) ? 'Meta' : 'Control'],
  })
  await expect(page.locator('body')).toHaveAttribute('data-link', 'https://example.org/path')
})

test('실제 셸의 상대 경로를 눌러 시험 워크트리 파일의 두 번째 줄로 이동한다', async ({ page }) => {
  test.skip(windows, '시험 파일은 POSIX 셸에서 만든다.')
  await openScratchTerminal(page)
  await run(page, "printf 'first\\nsecond\\n' > pitter-link-probe.txt && clear && echo pitter-link-probe.txt:2:1")
  const row = page
    .locator('.xterm-rows > div')
    .filter({ hasText: /^pitter-link-probe[.]txt:2:1\s*$/ })
    .first()
  await expect(row).toBeVisible()
  const screen = page.locator('.xterm-screen').last()
  const box = (await row.boundingBox())!
  const position = { x: 51, y: box.y - (await screen.boundingBox())!.y + box.height / 2 }
  await screen.hover({ position })
  await screen.click({
    position,
    modifiers: [(await page.evaluate(() => navigator.platform.startsWith('Mac'))) ? 'Meta' : 'Control'],
  })
  const file = page.locator('[data-file-view="pitter-link-probe.txt"]')
  await expect(file).toContainText('second')
  await expect(file.locator('[data-line="2"]')).toHaveCount(1)
})

test('실제 출력에서 다음 결과와 이전 결과를 찾고 셸 입력으로 돌아간다', async ({ page }) => {
  await openScratchTerminal(page)
  await run(
    page,
    windows ? 'Clear-Host; "search-$((20+22)) search-$((20+22))"' : 'clear; echo search-$((20+22)) search-$((20+22))',
  )
  await expect(screenText(page)).toContainText('search-42 search-42')
  const box = page.locator('.xterm textarea').last()
  await box.focus()
  const mod = await page.evaluate(() => (navigator.platform.startsWith('Mac') ? 'Meta' : 'Control'))
  await page.keyboard.press(mod === 'Meta' ? 'Meta+f' : 'Control+Shift+f')
  const panel = page.locator('[data-terminal-search]')
  const input = panel.getByRole('textbox')
  await input.fill('search-42')
  await expect(panel.getByRole('status')).toHaveText('1/2')
  await input.press(mod + '+g')
  await expect(panel.getByRole('status')).toHaveText('2/2')
  await input.press(mod + '+Shift+g')
  await expect(panel.getByRole('status')).toHaveText('1/2')
  await input.press('Escape')
  await expect(box).toBeFocused()
  await run(page, 'echo after-$((20+23))')
  await expect(screenText(page)).toContainText('after-43')
})
