import { verifyTerminalKeys } from './verify-terminal-keys.js'
import { expect, test, type Page } from '@playwright/test'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

// A real server and the orca on a conformance test device. Creates terminals only in the test worktree.
test.skip(!process.env.PITTER_E2E_HOST, 'Skipped without PITTER_E2E_HOST')
test.describe.configure({ mode: 'serial' })

// A Windows device uses PowerShell, which has no stty or seq.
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
  // The same terminal tab should open automatically and its snapshot be restored.
  await expect(page.locator('[data-terminal]')).toHaveAttribute('data-terminal', id!, { timeout: 20000 })
  await expect(screenText(page)).toContainText('restore-42', { timeout: 15_000 })
})

test('large output does not freeze the screen', async ({ page }) => {
  test.setTimeout(120_000)
  await openScratchTerminal(page)
  await run(page, windows ? '1..200000; "done-$(20+22)"' : 'seq 1 300000 && echo done-$((20+22))')
  // Types after the output ends. Input typed ahead during output may be dropped depending on shell settings (remaining risks in the B1a results).
  await expect(screenText(page)).toContainText('done-42', { timeout: 60_000 })
  await expect(screenText(page)).toContainText(windows ? '200000' : '300000')
  await run(page, 'echo after-$((40+2))')
  await expect(screenText(page)).toContainText('after-42', { timeout: 90_000 })
  // Checks that the screen is not frozen: the tab row button responds at once.
  await page.getByRole('button', { name: 'New tab', exact: true }).click({ timeout: 2_000 })
})

test('korean text round-trips', async ({ page }) => {
  await openScratchTerminal(page)
  await page.locator('.xterm').last().click()
  // Real IME composition is checked by hand. This checks that committed Hangul is sent only once.
  // Looks for the value the shell computed (한글-2). The input line and suggestions show $((1+1)) as is, so they are not counted.
  await page.keyboard.insertText('echo 한글-$((1+1))')
  await page.keyboard.press('Enter')
  await expect(screenText(page)).toContainText('한글-2', { timeout: 15_000 })
  const text = await screenText(page).innerText()
  expect(text.split('한글-2').length - 1).toBe(1)
})

test('reloading nested splits keeps the selected pane and split directions', async ({ page }) => {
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

test('pastes several lines and returns from the alternate screen', async ({ page }) => {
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
  await run(
    page,
    windows
      ? '$e=[char]27; [Console]::Write("${e}[?1049h${e}[Halt-$(40+2)"); Start-Sleep 2; [Console]::Write("${e}[?1049l")'
      : "printf '\\033[?1049h\\033[Halt-%d' 42; sleep 2; printf '\\033[?1049l'",
  )
  await expect(screenText(page)).toContainText('alt-42')
  await expect(screenText(page)).not.toContainText('second-12')
  await expect(screenText(page)).toContainText('second-12')
})

test('does not send uncommitted Hangul composition and sends only the committed text once', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Uses Chromium input method composition events.')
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

test('a plain click does not open a web address, and a modifier click opens it once', async ({ page }) => {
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
  const actions = page.getByRole('dialog', { name: 'https://example.org/path' })
  await expect(actions.getByRole('button', { name: 'Open in browser' })).toBeFocused()
  await expect(page.locator('body')).not.toHaveAttribute('data-link', /.+/)
  await page.keyboard.press('Escape')
  await expect(actions).toHaveCount(0)
  await screen.click({
    position: pos,
    modifiers: [(await page.evaluate(() => navigator.platform.startsWith('Mac'))) ? 'Meta' : 'Control'],
  })
  await expect(page.locator('body')).toHaveAttribute('data-link', 'https://example.org/path')
})

test('clicking a relative path in a real shell goes to the second line of a test worktree file', async ({ page }) => {
  await openScratchTerminal(page)
  await run(
    page,
    windows
      ? 'Set-Content -Path pitter-link-probe.txt -Value first,second -Encoding ascii; Clear-Host; "pitter-link-probe.txt:2:1"'
      : "printf 'first\\nsecond\\n' > pitter-link-probe.txt && clear && echo pitter-link-probe.txt:2:1",
  )
  const row = page
    .locator('.xterm-rows > div')
    .filter({ hasText: /^pitter-link-probe[.]txt:2:1\s*$/ })
    .first()
  await expect(row).toBeVisible()
  const screen = page.locator('.xterm-screen').last()
  const box = (await row.boundingBox())!
  const position = { x: 51, y: box.y - (await screen.boundingBox())!.y + box.height / 2 }
  await screen.hover({ position })
  await screen.click({ position })
  await page
    .getByRole('dialog', { name: 'pitter-link-probe.txt:2:1' })
    .getByRole('button', { name: 'Open file' })
    .click()
  const file = page.locator('[data-file-view="pitter-link-probe.txt"]')
  await expect(file).toContainText('second')
  await expect(file.locator('[data-line="2"]')).toHaveCount(1)
})

test('finds the next and previous results in real output and returns to shell input', async ({ page }) => {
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

test('checks Enter input in the shell byte by byte for each modifier and keyboard mode', async ({ page }) => {
  test.skip(windows, 'Uses POSIX tty and termios.')
  await openScratchTerminal(page)
  await verifyTerminalKeys(page, run)
})

test('saves a test terminal pane title on the host and restores the automatic title after a reload', async ({
  page,
}) => {
  await openScratchTerminal(page)
  const term = page.locator('[data-terminal]')
  const id = await term.getAttribute('data-terminal')
  const header = page.locator('.pane-header')
  const name = header.locator('.pane-name')
  const edit = header.getByRole('textbox', { name: 'Pane title' })
  const title = 'Title check ' + Date.now()
  await name.click()
  await edit.fill(title)
  await edit.press('Enter')
  await expect(name).toHaveText(title, { timeout: 15000 })
  await page.reload()
  await expect(term).toHaveAttribute('data-terminal', id!, { timeout: 20000 })
  await expect(name).toHaveText(title)
  await header.getByRole('button', { name: 'Clear Pane Title' }).click()
  await expect(name).not.toHaveText(title, { timeout: 15000 })
  await expect(name).toBeEnabled()
  await page.reload()
  await expect(term).toHaveAttribute('data-terminal', id!, { timeout: 20000 })
  await expect(name).not.toHaveText(title)
  await expect(header.getByRole('button', { name: 'Clear Pane Title' })).toHaveCount(0)
})

test('clearing the screen and resetting input modes from two windows keeps the same shell', async ({
  page,
  context,
}) => {
  test.skip(windows, 'Opens the alternate screen with printf in a POSIX shell.')
  await openScratchTerminal(page)
  const term = page.locator('[data-terminal]')
  const id = await term.getAttribute('data-terminal')
  const action = async (name: string) => {
    await term.click({ button: 'right' })
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  await run(page, 'pitterkeep=41; echo old-line-$((pitterkeep+1))')
  await expect(screenText(page)).toContainText('old-line-42', { timeout: 15000 })
  const second = await context.newPage()
  await second.goto(E2E_URL)
  await expect(second.locator('[data-terminal]')).toHaveAttribute('data-terminal', id!, { timeout: 20000 })
  await expect(screenText(second)).toContainText('old-line-42', { timeout: 10000 })
  await action('Clear Screen')
  await expect(screenText(second)).not.toContainText('old-line-42', { timeout: 15000 })
  await run(page, 'echo kept-line-$((pitterkeep+2))')
  await expect(screenText(second)).toContainText('kept-line-43', { timeout: 15000 })
  await second.reload()
  await expect(screenText(second)).toContainText('kept-line-43', { timeout: 15000 })
  await expect(screenText(second)).not.toContainText('old-line-42')
  await run(page, "printf '\\033[?1049h\\033[Halt-line-%s\\r\\n' 44; sleep 3")
  await expect(screenText(second)).toContainText('alt-line-44', { timeout: 15000 })
  await expect(screenText(second)).not.toContainText('kept-line-43')
  await action('Reset Terminal')
  await expect(screenText(second)).toContainText('kept-line-43', { timeout: 15000 })
  await second.reload()
  await expect(screenText(second)).toContainText('kept-line-43', { timeout: 15000 })
  await expect(screenText(second)).not.toContainText('alt-line-44')
  await run(page, 'echo same-shell-$((pitterkeep+4))')
  await expect(screenText(second)).toContainText('same-shell-45', { timeout: 15000 })
})

test('after losing the branch creation response, only looks up the result with the same request and keeps the original shell', async ({
  page,
}) => {
  test.skip(!!process.env.PITTER_E2E_REPO, 'Creates only in the test repository.')
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          document.documentElement.dataset.hasFork = String(text.includes('fork-proof-42'))
        },
      },
    }),
  )
  const calls: { requestId: string; name: string; baseBranch: string; replay?: boolean }[] = []
  await page.route('**/api/v1/hosts/*/worktrees', async (route) => {
    const body = route.request().postDataJSON()
    if (!body.name?.startsWith(E2E_SCRATCH) || !body.name.endsWith('-fork') || !body.baseBranch?.includes(E2E_SCRATCH))
      return route.abort()
    calls.push(body)
    if (calls.length === 1) {
      const response = await route.fetch({ timeout: 60000 })
      if (!response.ok()) return route.fulfill({ response })
      return route.abort()
    }
    if (!body.replay || body.requestId !== calls[0]!.requestId) return route.abort()
    return route.continue()
  })
  await openScratchTerminal(page)
  await run(page, 'echo fork-proof-$((40+2))')
  await expect(screenText(page)).toContainText('fork-proof-42', { timeout: 15000 })
  const term = page.locator('[data-terminal]')
  const id = await term.getAttribute('data-terminal')
  await term.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Fork Agent Session…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Fork Agent Session' })
  await dialog.getByRole('button', { name: 'Create fork' }).click()
  await dialog.getByRole('button', { name: 'Check if it was created' }).click({ timeout: 65000 })
  await expect(dialog).toHaveCount(0, { timeout: 15000 })
  expect(calls).toHaveLength(2)
  expect(calls[1]).toEqual({ ...calls[0], replay: true })
  await expect(page.locator('[data-kind=worktree]').filter({ hasText: calls[0]!.name })).toHaveCount(1)
  await expect(page.locator('html')).toHaveAttribute('data-has-fork', 'true')
  await expect(term).toHaveAttribute('data-terminal', id!)
  await run(page, 'echo fork-original-$((40+3))')
  await expect(screenText(page)).toContainText('fork-original-43', { timeout: 15000 })
})

test('changes folder with OSC 7 in a real shell and goes to line 2, column 3 of a file with spaces', async ({
  page,
}) => {
  test.skip(windows, 'Checks OSC 7 output from a POSIX shell.')
  await openScratchTerminal(page)
  await run(
    page,
    `mkdir -p probe && cd probe && printf 'first\\nsecond\\n' > "link test.txt" && clear && printf '\\033]7;file://localhost%s\\007' "$PWD" && echo 'File "link test.txt", line 2, column 3'`,
  )
  const row = page
    .locator('.xterm-rows > div')
    .filter({ hasText: /^File "link test.txt", line 2, column 3\s*$/ })
    .first()
  await expect(row).toBeVisible()
  const screen = page.locator('.xterm-screen').last()
  const box = (await row.boundingBox())!
  const position = { x: 89, y: box.y - (await screen.boundingBox())!.y + box.height / 2 }
  await screen.hover({ position })
  await screen.click({
    position,
    modifiers: [(await page.evaluate(() => navigator.platform.startsWith('Mac'))) ? 'Meta' : 'Control'],
  })
  const file = page.locator('[data-file-view="probe/link test.txt"]')
  await expect(file).toContainText('second')
  await expect(file.locator('[data-line="2"]')).toHaveCount(1)
  await expect(file.locator('[data-column="3"]')).toHaveCount(1)
})

// The shell, PTY and input path use the real server. Only the history response is replaced, and chat sends do not reach the server.
test('linking synthetic history to a real shell and switching 20 times keeps the shell, the message being read and the draft', async ({
  page,
}) => {
  test.setTimeout(90000)
  let first = 0
  let opened = 0
  let writes = 0
  let sent = 0
  await page.routeWebSocket(/./, (socket) => {
    const server = socket.connectToServer()
    socket.onMessage((data) => {
      const frame = typeof data === 'string' ? JSON.parse(data) : null
      if (frame?.type === 'terminal.open') opened++
      // PowerShell with focus reporting on receives CSI I/O on every switch.
      if (frame?.type === 'terminal.input' && frame.data !== '\x1b[I' && frame.data !== '\x1b[O') writes++
      if (frame?.type !== 'terminal.chat') return server.send(data)
      if (frame.action.kind === 'send') {
        sent++
        return
      }
      const { reqId, hostId, terminalId } = frame
      const items = Array.from({ length: 40 }, (_, i) => ({
        id: 'row' + (i + first),
        kind: i % 2 ? 'assistant' : 'user',
        revision: 1,
        text: 'Message ' + (i + first),
      }))
      socket.send(
        JSON.stringify({
          v: 1,
          type: 'terminal.conversation',
          reqId,
          hostId,
          terminalId,
          conversation: {
            sessionId: 'test-only',
            incarnation: 'test-run',
            agent: 'codex',
            status: 'idle',
            ...(frame.action.kind === 'read' ? { items } : {}),
          },
        }),
      )
    })
  })
  await openScratchTerminal(page)
  const terminal = page.locator('[data-terminal]')
  const original = await terminal.elementHandle()
  const pid = async (label: string) => {
    await run(page, windows ? 'Write-Output ("' + label + '-" + $PID)' : 'echo ' + label + '-$$')
    const row = page
      .locator('.xterm-rows > div')
      .filter({ hasText: new RegExp('^' + label + '-[0-9]+\\s*$') })
      .last()
    await expect(row).toBeVisible()
    return (await row.innerText()).trim().split('-').at(-1)
  }
  const before = await pid('before')
  const initialWrites = writes
  const chat = page.getByRole('button', { name: 'Switch to chat' })
  const back = page.getByRole('button', { name: 'Switch to terminal' })
  const box = page.locator('.terminal-compose textarea')
  const message = page.locator('[data-message-id=row14]')
  const offset = () =>
    message.evaluate(
      (el) => el.getBoundingClientRect().top - el.closest('[role=log]')!.parentElement!.getBoundingClientRect().top,
    )
  let baseline = 0
  for (let n = 0; n < 20; n++) {
    first = (n % 3) * 2
    await chat.click()
    await expect(page.getByRole('log')).toContainText('Message ' + (39 + first))
    if (n === 0) {
      await box.fill('Unsent draft')
      await message.evaluate((el) => el.scrollIntoView({ block: 'start' }))
      await expect(page.locator('.chat-jump')).toHaveAttribute('aria-hidden', 'false')
      baseline = await offset()
    }
    await expect(box).toHaveValue('Unsent draft')
    await expect.poll(async () => Math.abs((await offset()) - baseline)).toBeLessThanOrEqual(1)
    await back.click()
    await expect(terminal.locator('textarea')).toBeFocused()
    expect(await terminal.evaluate((el, old) => el === old, original)).toBe(true)
  }
  expect({ opened, writes, sent }).toEqual({ opened: 1, writes: initialWrites, sent: 0 })
  expect(await pid('after')).toBe(before)
})

test('types into the same shell after detaching a tab, merging it back and reloading', async ({ page }) => {
  test.setTimeout(90000)
  let opens = 0
  page.on('websocket', (socket) =>
    socket.on('framesent', ({ payload }) => {
      if (typeof payload === 'string' && payload.includes('"terminal.open"')) opens++
    }),
  )
  await openScratchTerminal(page)
  const active = page.locator('[data-tab][data-active=true]')
  const origin = await active.getAttribute('data-tab')
  const original = page.locator(`[data-tab="${origin}"]`)
  await active.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split right' }).click()
  const panes = page.locator('[data-pane]:visible')
  await expect(panes).toHaveCount(2)
  const selected = page.locator('[data-pane][data-selected=true]:visible')
  const term = selected.locator('[data-terminal]')
  const id = await term.getAttribute('data-terminal')
  const output = selected.locator('.xterm-rows')
  async function probe(step: number) {
    await expect(term).toHaveAttribute('data-terminal', id!, { timeout: 20000 })
    await selected.locator('.xterm').click()
    const command = windows
      ? (step === 0 ? '$ptMove=$PID; $ptCount=40; ' : '') + '$ptCount++; if ($PID -eq $ptMove) { "alive-$ptCount" }'
      : (step === 0 ? 'ptMove=$$; ptCount=40; ' : '') + '((ptCount+=1)); [ "$ptMove" = "$$" ] && echo alive-$ptCount'
    await page.keyboard.insertText(command)
    await page.keyboard.press('Enter')
    await expect(output).toContainText('alive-' + (41 + step), { timeout: 15000 })
    expect(opens).toBe(2)
  }
  await probe(0)
  for (const detach of [true, false]) {
    const box = (await original.boundingBox())!
    await selected.locator('.pane-grip').hover()
    await page.mouse.down()
    await page.mouse.move(box.x + (detach ? box.width - 3 : box.width / 2), box.y + box.height / 2)
    await expect(original).toHaveAttribute('data-pane-drop', detach ? 'after' : 'inside')
    if (!detach) {
      const preview = page.locator('[data-pane-preview]')
      await expect(preview).toBeVisible()
      const area = (await preview.boundingBox())!
      await page.mouse.move(area.x + area.width / 2, area.y + 15)
      await expect(preview.locator('.pane-drop')).toHaveAttribute('data-edge', 'top')
    }
    await page.mouse.up()
    await expect(page.locator('[data-pane-preview]')).toHaveCount(0)
    await expect(panes).toHaveCount(detach ? 1 : 2)
    await probe(detach ? 1 : 2)
  }
  await page.reload()
  await expect(panes).toHaveCount(2, { timeout: 20000 })
  await probe(3)
  expect((await selected.boundingBox())!.y).toBeLessThan((await panes.first().boundingBox())!.y)
})
