import { existsSync } from 'node:fs'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { loadDevHost, prepareDevHome } from '../../../packages/orca-client/conformance/dev-hosts.js'
import { raw } from '../../../packages/orca-client/conformance/raw.js'
import {
  listWorktrees,
  orcaFiles,
  readTerminal,
  sendInput,
  type OrcaConnection,
} from '../../../packages/orca-client/src/index.js'
import { E2E_EXT_URL, E2E_PORT, E2E_SCRATCH, E2E_TOKEN, E2E_URL } from './real-env.js'

// 실제 서버와 적합성 시험 기기의 orca. 화면에서 시험 워크트리를 만들고 지운다.
// PITTER_E2E_AGENT=1이면 실제 Claude가 파일을 만들고, 아니면 터미널 명령으로 만든다.
const hostName = process.env.PITTER_E2E_HOST
test.skip(!hostName, 'PITTER_E2E_HOST가 없으면 건너뛴다')
test.describe.configure({ mode: 'serial' })
test.setTimeout(180_000)

const PIN = '482913'
const windows = process.env.PITTER_E2E_WINDOWS === '1'
const suffix = Date.now().toString(36)
let conn: OrcaConnection

const found = async (name: string) =>
  (await listWorktrees(conn)).worktrees.find((w) => w.path.replace(/\\/g, '/').endsWith(`/${name}`))

/** 워크트리에 터미널 하나를 열고, 거기서 파일을 쓰는 손을 준다. */
async function writer(name: string) {
  const { id } = (await found(name))!
  const { terminal } = (await raw(conn, 'terminal.create', { worktree: `id:${id}` })) as {
    terminal: { handle: string }
  }
  // 셸이 뜨기 전에 친 글은 Windows에서 일부가 사라진다. 프롬프트를 기다린다.
  const prompt = async () => {
    const { lines } = await readTerminal(conn, { handle: terminal.handle, limit: 20, screen: false })
    return lines.findLast((l) => l.trim() !== '')?.trim() ?? ''
  }
  await expect.poll(prompt, { timeout: 40_000 }).toMatch(/[>%$#❯➜✗]$/)
  return async (file: string, text: string) => {
    const line = windows ? `Set-Content -Path ${file} -Value '${text}'` : `printf '${text}' > ${file}`
    await sendInput(conn, terminal.handle, `${line}\r`, { id: 'krill-conformance', type: 'desktop' })
    const read = () => orcaFiles.read(conn, id, file).then((f) => f.content.trim(), String)
    await expect.poll(read, { timeout: 30_000 }).toBe(text)
  }
}
async function create(p: Page, name: string) {
  await p.getByRole('button', { name: 'New worktree in krill-conformance' }).click({ timeout: 20_000 })
  const dialog = p.getByRole('dialog', { name: 'New worktree' })
  await expect(dialog.getByRole('textbox', { name: 'Base branch' })).toHaveValue(/^ma/, { timeout: 20_000 })
  await dialog.getByLabel('Name', { exact: true }).fill(name)
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(p.getByText('Start agent')).toBeVisible({ timeout: 60_000 })
  expect(await found(name)).toBeTruthy()
}
const row = (p: Page, name: string) => p.locator('[data-kind="worktree"]').filter({ hasText: name })
const removeDialog = (p: Page) => p.getByRole('dialog', { name: 'Delete worktree' })
const goneFromOrca = async (name: string, path: string) => {
  expect(await found(name)).toBeUndefined()
  if (hostName === 'macbook') expect(existsSync(path)).toBe(false)
}

let wide: Page
let phoneCtx: BrowserContext
let phone: Page
test.beforeAll(async ({ browser }) => {
  prepareDevHome()
  conn = loadDevHost(hostName!)
  wide = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  phone = await phoneCtx.newPage()
})
test.afterAll(async () => {
  await wide.close()
  await phoneCtx.close()
})

test('맥 창에서 만들고, 확인하는 사이 바뀌면 지우지 않고, 다시 확인하면 지운다', async () => {
  const name = `${E2E_SCRATCH}w${suffix}`
  await wide.goto(E2E_URL)
  await create(wide, name)
  const { path } = (await found(name))!

  if (process.env.PITTER_E2E_AGENT === '1') {
    await wide.getByRole('menuitem', { name: /Claude Code/ }).click()
    const box = wide.locator('[data-composer] textarea')
    await box.fill('Create a file named made.txt containing the word one. Then reply with only: DONE-42')
    await box.press('Enter')
    await expect(wide.locator('[data-item="answer"]').filter({ hasText: 'DONE-42' })).toBeVisible({ timeout: 120_000 })
  } else await wide.keyboard.press('Escape')
  const write = await writer(name)
  if (process.env.PITTER_E2E_AGENT !== '1') await write('made.txt', 'one')
  await expect(row(wide, name)).toBeVisible()

  await row(wide, name).getByText(name).click({ button: 'right' })
  await wide.getByRole('menuitem', { name: 'Delete worktree' }).click()
  const dialog = removeDialog(wide)
  await expect(dialog.getByText('1 uncommitted files will be lost')).toBeVisible({ timeout: 20_000 })
  await dialog.getByRole('textbox').fill(name)
  // 파일 수는 그대로이고 내용만 바뀐다.
  await write('made.txt', 'two')
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(dialog.getByText('Something changed. Please review it again.')).toBeVisible({ timeout: 20_000 })
  await expect(dialog.getByRole('textbox')).toHaveValue('')
  expect(await found(name)).toBeTruthy()

  await dialog.getByRole('checkbox').check()
  await expect(dialog.getByText('This branch has never been pushed')).toBeVisible()
  await dialog.getByRole('textbox').fill(name)
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(dialog).toBeHidden({ timeout: 90_000 })
  await expect(row(wide, name)).toHaveCount(0, { timeout: 15_000 })
  await expect(wide.locator('[data-tab]')).toHaveCount(0)
  // 닫힌 세션이 '다른 세션'으로 남지 않는다.
  await expect(wide.locator('[data-kind="agent"]')).toHaveCount(0, { timeout: 30_000 })
  await expect(wide.locator('[data-rect="notices"]')).toHaveCount(0)
  await goneFromOrca(name, path)
})

test('폰에서 만들고, 이 폴더에만 있는 파일이 있으면 잠금을 풀어야 지운다', async () => {
  const api = (path: string, method: string, body?: object) =>
    fetch(`http://127.0.0.1:${E2E_PORT}/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${E2E_TOKEN}`, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  await api('/admin-lock/pin', 'PUT', { pin: PIN })
  const { code } = (await (await api('/remote/code', 'POST')).json()) as { code: string }
  await phone.goto(`${E2E_EXT_URL}/pair?code=${code}`)
  await phone.getByLabel('Name of this phone').fill('E2E phone')
  await phone.getByRole('button', { name: 'Add this phone' }).tap()
  await expect(phone.getByRole('heading', { name: 'Bots' })).toBeVisible({ timeout: 20_000 })
  await phone.goto(`${E2E_EXT_URL}/?lang=en`)
  await phone.getByRole('button', { name: 'Spaces' }).tap()

  const name = `${E2E_SCRATCH}p${suffix}`
  await create(phone, name)
  const { path } = (await found(name))!
  await phone.touchscreen.tap(195, 20)
  const write = await writer(name)
  await write('.gitignore', '*')
  await write('.env', 'A=1')

  // 실제 손가락처럼 길게 누른다.
  const target = row(phone, name).getByText(name, { exact: true }).first()
  await target.scrollIntoViewIfNeeded()
  const b = (await target.boundingBox())!
  const cdp = await phoneCtx.newCDPSession(phone)
  const at = [{ x: b.x + 20, y: b.y + b.height / 2 }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at })
  await new Promise((r) => setTimeout(r, 700))
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })

  const dialog = removeDialog(phone)
  await expect(dialog.getByText('2 files that exist only here will be lost')).toBeVisible({ timeout: 20_000 })
  await expect(dialog.getByText('.env', { exact: false })).toBeVisible()
  await dialog.getByRole('textbox').fill(name)
  await dialog.getByRole('button', { name: 'Delete', exact: true }).tap()
  const lock = phone.getByRole('dialog', { name: 'Remote admin lock' })
  await expect(lock).toBeVisible()
  // 잠금을 풀지 않으면 지우지 않는다.
  await lock.getByRole('button', { name: 'Cancel' }).tap()
  expect(await found(name)).toBeTruthy()
  await dialog.getByRole('button', { name: 'Delete', exact: true }).tap()
  await lock.getByLabel('PIN').fill(PIN)
  await lock.getByRole('button', { name: 'Unlock' }).tap()
  await expect(dialog).toBeHidden({ timeout: 90_000 })
  await expect(row(phone, name)).toHaveCount(0, { timeout: 15_000 })
  await goneFromOrca(name, path)
})
