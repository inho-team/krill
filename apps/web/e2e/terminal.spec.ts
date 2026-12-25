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

test('실제 셸의 상대 경로를 눌러 시험 워크트리 파일의 두 번째 줄로 이동한다', async ({ page }) => {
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

test('셸에서 보조키와 키보드 모드별 Enter 입력을 바이트로 확인한다', async ({ page }) => {
  test.skip(windows, 'POSIX의 tty와 termios를 사용한다.')
  await openScratchTerminal(page)
  const mac = await page.evaluate(() => navigator.platform.startsWith('Mac'))
  // 입력을 명령으로 실행하지 않고 원시 바이트로 읽는다. 시험이 실패해도 시간 제한 뒤 셸 상태를 복원한다.
  const probe = String.raw`import os, tty, termios, select
saved = termios.tcgetattr(0)
try:
    tty.setraw(0)
    for i,mode in enumerate(["", "\x1b[>4;2m", "\x1b[>1u", "\x1b[<u\x1b[>4;0m", "", ""]):
        print(mode+"\r\nkey-ready-"+str(i),flush=True)
        data=b""
        while not data.endswith(b"!"):
            if not select.select([0],[],[],12)[0]: raise TimeoutError()
            data+=os.read(0,128)
        print("\r\nkey-"+str(i)+"="+data.hex(),flush=True)
finally:
    print(("\x1b[<u" if i == 2 else "")+"\x1b[>4;0m",flush=True)
    termios.tcsetattr(0,termios.TCSANOW,saved)`
  await run(page, `python3 -c 'import base64;exec(base64.b64decode("${Buffer.from(probe).toString('base64')}"))'`)
  const verify = async (i: number, keys: string[], bytes: string) => {
    await expect(screenText(page)).toContainText('key-ready-' + i, { timeout: 12000 })
    for (const key of keys) await page.keyboard.press(key)
    await page.keyboard.insertText('!')
    await expect(screenText(page)).toContainText('key-' + i + '=' + Buffer.from(bytes + '!').toString('hex'))
  }
  await verify(
    0,
    [
      'Shift+Enter',
      'Alt+ArrowLeft',
      'Alt+ArrowRight',
      'Control+Backspace',
      ...(mac ? ['Meta+ArrowLeft', 'Meta+ArrowRight', 'Meta+Backspace', 'Meta+Delete'] : []),
    ],
    '\x1b\r\x1bb\x1bf\x17' + (mac ? '\x01\x05\x15\x0b' : ''),
  )
  await verify(1, ['Shift+Enter', 'Alt+Enter'], '\x1b[27;2;13~\x1b[27;3;13~')
  await verify(2, ['Shift+Enter', 'Control+Enter', 'Alt+ArrowLeft'], '\x1b[13;2u\x1b[13;5u\x1b[1;3D')
  await verify(3, ['Shift+Enter', 'Alt+ArrowRight'], '\x1b\r\x1bf')
  // xterm이 조합 위치를 타이머로 갱신하기 전에 후속 키가 먼저 오는 상황을 재현한다.
  for (const [i, shift] of [
    [4, false],
    [5, true],
  ] as const) {
    await expect(screenText(page)).toContainText('key-ready-' + i)
    await page
      .locator('.xterm textarea')
      .last()
      .evaluate((el, shiftKey) => {
        const box = el as HTMLTextAreaElement
        box.value = ''
        box.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
        box.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: '한글' }))
        box.value = '한글'
        box.setSelectionRange(2, 2)
        box.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '한글' }))
        for (const type of ['keydown', 'keyup'])
          box.dispatchEvent(
            new KeyboardEvent(type, {
              key: 'Enter',
              code: 'Enter',
              keyCode: 13,
              shiftKey,
              bubbles: true,
              cancelable: true,
            }),
          )
      }, shift)
    await verify(i, [], shift ? '한글\x1b\r' : '한글\r')
  }
})

test('시험 터미널의 칸 제목을 호스트에 저장하고 새로고침 뒤 자동 제목으로 되돌린다', async ({ page }) => {
  await openScratchTerminal(page)
  const term = page.locator('[data-terminal]')
  const id = await term.getAttribute('data-terminal')
  const header = page.locator('.pane-header')
  const name = header.locator('.pane-name')
  const edit = header.getByRole('textbox', { name: 'Pane title' })
  const title = '제목 검증 ' + Date.now()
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

test('두 창에서 화면을 지우고 입력 모드를 초기화해도 같은 셸을 유지한다', async ({ page, context }) => {
  test.skip(windows, '대체 화면은 POSIX 셸의 printf로 연다.')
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

test('분기 생성 응답을 잃으면 같은 요청으로 결과만 조회하고 원래 셸을 유지한다', async ({ page }) => {
  test.skip(!!process.env.PITTER_E2E_REPO, '시험 전용 저장소에서만 만든다.')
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

test('실제 셸에서 OSC 7로 폴더를 바꾸고 공백이 있는 파일의 두 번째 줄 세 번째 열로 이동한다', async ({ page }) => {
  test.skip(windows, 'POSIX 셸의 OSC 7 출력을 검사한다.')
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

// 셸·PTY·입력 경로는 실제 서버를 쓴다. 기록 조회 응답만 대체하고 채팅 전송은 서버로 보내지 않는다.
test('실제 셸에 합성 기록을 연결해 20회 전환해도 셸과 읽던 메시지, 초안을 유지한다', async ({ page }) => {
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
      // 포커스 보고를 켠 PowerShell은 전환할 때마다 CSI I/O를 받는다.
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
      await box.fill('아직 보내지 않은 초안')
      await message.evaluate((el) => el.scrollIntoView({ block: 'start' }))
      await expect(page.locator('.chat-jump')).toHaveAttribute('aria-hidden', 'false')
      baseline = await offset()
    }
    await expect(box).toHaveValue('아직 보내지 않은 초안')
    await expect.poll(async () => Math.abs((await offset()) - baseline)).toBeLessThanOrEqual(1)
    await back.click()
    await expect(terminal.locator('textarea')).toBeFocused()
    expect(await terminal.evaluate((el, old) => el === old, original)).toBe(true)
  }
  expect({ opened, writes, sent }).toEqual({ opened: 1, writes: initialWrites, sent: 0 })
  expect(await pid('after')).toBe(before)
})

test('탭을 분리하고 다시 합친 뒤 새로고침해도 같은 셸에 입력한다', async ({ page }) => {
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
