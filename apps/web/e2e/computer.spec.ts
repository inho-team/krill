import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { E2E_EXT_URL, E2E_PORT, E2E_SCRATCH, E2E_TOKEN, E2E_URL } from './real-env.js'

// 앱 조작 실기: 실제 채팅, 실제 pitter 명령, 시험 파일을 연 TextEdit(맥)·메모장(Windows).
// 사용자의 문서를 건드리지 않게, 그 앱이 이미 켜져 있으면 시험하지 않는다.
test.skip(process.env.PITTER_E2E_COMPUTER !== '1', 'PITTER_E2E_COMPUTER=1이 없으면 건너뛴다')
test.setTimeout(240_000)

const windows = process.env.PITTER_E2E_WINDOWS === '1'
const APP = windows ? 'notepad' : 'com.apple.TextEdit'
const shots = process.env.PITTER_E2E_SHOTS
const root = fileURLToPath(new URL('../../../', import.meta.url))

type Done = { code: number; out: string; err: string }
function krill(args: string[], me: string, stdin = ''): Promise<Done> {
  const p = spawn(`${root}node_modules/.bin/tsx`, [`${root}packages/cli/src/main.ts`, ...args], {
    env: { ...process.env, PITTER_USER_DATA: `/tmp/krill-b1a-e2e-${E2E_PORT}`, ORCA_AGENT_SESSION_ID: me },
  })
  let out = ''
  let err = ''
  p.stdout.on('data', (d) => (out += String(d)))
  p.stderr.on('data', (d) => (err += String(d)))
  p.stdin.end(stdin)
  return new Promise((resolve) => p.on('close', (code) => resolve({ code: code ?? -1, out, err })))
}
const shot = async (p: Page, name: string) => {
  if (shots) await p.screenshot({ path: `${shots}/${name}.png` })
}

test('허용한 앱만 읽고 조작하고, 폰에서 멈추고 허용한다', async ({ page, browser }) => {
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const phone = await phoneCtx.newPage()
  let me = ''
  const computer = (args: string[], stdin?: string) => krill(['computer', ...args], me, stdin)
  const json = async (args: string[]) => {
    const r = await krill([...args, '--json'], me)
    expect(r.err).toBe('')
    return JSON.parse(r.out) as never
  }
  const pid = async () =>
    ((await json(['computer', 'apps'])) as { apps: { id: string; pid: number }[] }).apps.find(
      (a) => a.id.toLowerCase() === APP.toLowerCase(),
    )?.pid
  const settings = async (on: boolean) => {
    await page.getByRole('button', { name: 'Settings' }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('button', { name: 'Daemons · remote' }).click()
    const box = dialog.getByLabel('Allow app control')
    await expect(box).toBeEnabled({ timeout: 20_000 })
    await box.click()
    await expect(box).toBeChecked({ checked: on, timeout: 30_000 })
    await box.scrollIntoViewIfNeeded()
    await shot(page, on ? 'settings-on' : 'settings-off')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
  const sh = async (command: string) => {
    const { worktrees } = (await json(['worktree', 'list'])) as { worktrees: { id: string; name: string }[] }
    const wt = worktrees.find((w) => w.name.startsWith(E2E_SCRATCH) || w.id.includes(E2E_SCRATCH))!
    const r = await krill(['terminal', 'create', '--worktree', wt.id, '--command', command], me)
    expect(r.code, r.err).toBe(0)
  }

  await page.goto(E2E_URL)
  await page.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first().click({ timeout: 20_000 })
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /Claude Code/ }).click({ timeout: 20_000 })
  let mine: number | undefined
  try {
    const box = page.getByRole('textbox', { name: /anything/ })
    await box.fill('Reply with exactly the word: PONG')
    await box.press('Enter')
    // 채팅만 열려 있으면 된다. 그 기기의 Claude가 로그인되지 않았어도 이어 간다.
    await expect(page.getByRole('log')).toContainText(/PONG[\s\S]*(PONG|signed in)/, { timeout: 60_000 })
    // 목록에는 실사용 세션도 있다. 시험 워크트리의 것만 고르고 나머지는 오류에도 싣지 않는다.
    const { sessions } = (await json(['session', 'list'])) as { sessions: { id: string; worktreeId: string }[] }
    const ours = sessions.filter((s) => s.worktreeId.includes(E2E_SCRATCH)).map((s) => s.id)
    expect(ours).toHaveLength(1)
    me = ours[0]!

    const off = await computer(['apps'])
    expect(off).toMatchObject({ code: 1, err: expect.stringContaining('App control is off') })
    await settings(true)
    expect(await pid(), '앱이 이미 켜져 있다').toBeUndefined()

    await sh(
      windows
        ? "Set-Content krill-conf.txt 'first'; Start-Process notepad krill-conf.txt"
        : 'printf "first\\n" > krill-conf.txt; open -g -a TextEdit "$PWD/krill-conf.txt"',
    )
    await expect.poll(pid, { timeout: 20_000 }).toBeDefined()
    mine = await pid()

    // 거절하고, 그 거절을 허용으로 바꾼다.
    const use = ['use', '--app', APP, '--reason', '시험 파일의 글을 고치기']
    expect((await computer(['read', '--app', APP])).err).toContain('You have no permission for this app')
    const denied = computer(use)
    const card = page.getByRole('group', { name: /Wants to control/ })
    await expect(card).toBeVisible({ timeout: 30_000 })
    await shot(page, 'card-use')
    await card.getByRole('button', { name: 'Deny' }).click()
    expect(await denied).toMatchObject({ code: 1, err: expect.stringContaining('The user refused') })
    await page.getByRole('button', { name: /Change to allow/ }).click()
    expect(await computer(use)).toMatchObject({ code: 0 })
    await expect(page.getByText(/^Controlling /)).toBeVisible()
    await shot(page, 'using')

    // 읽고 입력한다.
    const read = await computer(['read', '--app', APP, '--shot'])
    expect(read.code, read.err).toBe(0)
    expect(read.out).toContain('first')
    expect(read.out).toContain('krill-shots')
    if (shots) console.log(read.out)
    const num = /^\s*(\d+)\s.*first/m.exec(read.out)![1]!
    const set = await computer(['set', '--app', APP, '--element', num], 'second\n')
    expect(set.code, set.err).toBe(0)
    if (shots) console.log(set.out)
    expect(set.out).toContain('second')
    const typed = await computer(['type', '--app', APP, '--element', num], ' third\n')
    if (shots) console.log(typed)
    expect((await computer(['read', '--app', APP, '--find', 'third'])).out).toContain('third')

    // 막는 앱은 부탁도 못 한다.
    const terminal = await computer([
      'use',
      '--app',
      windows ? 'C:\\Windows\\System32\\cmd.exe' : 'com.apple.Terminal',
      '--reason',
      'x',
    ])
    if (shots) console.log(terminal)
    expect(terminal.code).toBe(1)

    // 뒤에서 안 되는 동작은 앞으로 가져오기를 따로 묻는다.
    const right = ['click', '--app', APP, '--at', '40,120', '--button', 'right']
    if (!windows) {
      const refused = await computer(right)
      expect(refused).toMatchObject({ code: 1, err: expect.stringContaining('--front') })
    }
    const front = computer([...right, '--front', '--reason', '메뉴는 창이 앞에 있어야 열린다'])
    const once = page.getByRole('group', { name: /to the front/ })
    await expect(once).toBeVisible({ timeout: 30_000 })
    await shot(page, 'card-front')
    await once.getByRole('button', { name: 'Allow once' }).click()
    const fronted = await front
    if (shots) console.log(fronted)
    expect(fronted.code, fronted.err).toBe(0)
    const esc = computer(['key', '--app', APP, '--key', 'Escape', '--front', '--reason', '메뉴 닫기'])
    await expect(once).toBeVisible({ timeout: 30_000 })
    await once.getByRole('button', { name: 'Allow once' }).click()
    if (shots) console.log(await esc)

    // 폰에서 멈추고, 폰에서 다시 허용한다.
    const made = await fetch(`http://127.0.0.1:${E2E_PORT}/api/v1/remote/code`, {
      method: 'POST',
      headers: { authorization: `Bearer ${E2E_TOKEN}` },
    })
    await phone.goto(`${E2E_EXT_URL}/pair?code=${((await made.json()) as { code: string }).code}`)
    await phone.getByLabel('Name of this phone').fill('E2E phone')
    await phone.getByRole('button', { name: 'Add this phone' }).click()
    await expect(phone.getByRole('heading', { name: 'Bots' })).toBeVisible({ timeout: 20_000 })
    // 알림을 눌렀을 때 여는 주소로 들어간다.
    const { hosts } = (await json(['host', 'list'])) as { hosts: { id: string }[] }
    await phone.goto(`${E2E_EXT_URL}/?lang=en&chatHost=${hosts[0]!.id}&chat=${encodeURIComponent(me)}`)
    await expect(phone.getByText(/^Controlling /)).toBeVisible({ timeout: 20_000 })
    await shot(phone, 'phone-using')
    await phone.getByRole('button', { name: 'Stop', exact: true }).last().click()
    await expect(page.getByText(/^Controlling /)).toHaveCount(0)
    const stopped = await computer(['read', '--app', APP])
    expect(stopped).toMatchObject({ code: 1, out: '', err: expect.stringContaining('The user stopped this') })
    const again = computer(use)
    const onPhone = phone.getByRole('group', { name: /Wants to control/ })
    await expect(onPhone).toBeVisible({ timeout: 30_000 })
    await shot(phone, 'phone-card')
    await onPhone.getByRole('button', { name: 'Allow', exact: true }).click()
    expect(await again).toMatchObject({ code: 0 })
    expect((await computer(['read', '--app', APP, '--find', 'third'])).out).toContain('third')

    // Windows 메모장은 저장하지 않은 탭을 다음에 되살린다. 시험 글이 남지 않게 저장한다.
    if (windows) {
      const save = computer(['key', '--app', APP, '--key', 'CmdOrCtrl+S', '--front', '--reason', '시험 파일 저장'])
      await expect(once).toBeVisible({ timeout: 30_000 })
      await once.getByRole('button', { name: 'Allow once' }).click()
      const saved = await save
      if (shots) console.log(saved)
      expect(saved.code, saved.err).toBe(0)
    }

    // 기기 설정을 끄면 바로 끝난다.
    await settings(false)
    expect((await computer(['read', '--app', APP])).err).toContain('App control is off')
  } finally {
    // 이 시험이 연 앱만 끈다.
    if (mine) await sh(windows ? `Stop-Process -Id ${mine}` : `kill ${mine}`).catch(() => undefined)
    await page.waitForTimeout(3000)
    const tabs = page.locator('[data-tab]').filter({ has: page.getByRole('tab') })
    await tabs
      .first()
      .click({ button: 'right', timeout: 3_000 })
      .catch(() => undefined)
    await page
      .getByRole('menuitem', { name: 'Close session' })
      .click({ timeout: 3_000 })
      .catch(() => undefined)
    await phoneCtx.close()
  }
})
