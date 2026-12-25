import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { spawn } from 'node:child_process'
import electronPath from 'electron'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { startSite } from './site.js'

// 메뉴 명령부터 페이지가 놓이는 자리까지, 화면과 앱이 실제로 이어지는지 본다.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let win: Page
let userData: string
let site: Awaited<ReturnType<typeof startSite>>

const launch = async () => {
  app = await electron.launch({
    args: [main, '--lang=en'],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
}
beforeAll(async () => {
  site = await startSite()
  userData = mkdtempSync(join(tmpdir(), 'krill-browser-ui-'))
  await launch()
})
afterAll(async () => {
  await app?.close()
  await site?.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

/** PITTER_SHOTS를 주면 화면을 그 폴더에 남긴다. 커밋하지 않는다. */
const shot = async (name: string) => {
  if (process.env.PITTER_SHOTS) await win.screenshot({ path: join(process.env.PITTER_SHOTS, `${name}.png`) })
}
const address = () => win.locator('[data-active-pane] form input')
/** 창에 놓인 페이지(제목과 자리). */
const placed = () =>
  app.evaluate(({ BrowserWindow }) =>
    // 에이전트 페이지를 두는 투명 창은 뺀다.
    BrowserWindow.getAllWindows()
      .find((w) => w.getTitle() !== 'Pitter browser')!
      .contentView.children.flatMap((v) => {
        const wc = (v as Electron.WebContentsView).webContents
        return wc ? [{ title: wc.getTitle(), ...v.getBounds() }] : []
      }),
  )
const area = () =>
  win.locator('[data-active-pane] [data-rect=page]').evaluate((e) => {
    const r = e.getBoundingClientRect()
    return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }
  })
const command = (id: RegExp) =>
  app.evaluate(({ Menu }, source) => {
    const items = Menu.getApplicationMenu()!.items.flatMap((m) => m.submenu?.items ?? [])
    items.find((i) => new RegExp(source).test(i.label))!.click()
  }, id.source)

test('⌘⇧B로 연 탭에 주소를 적으면 페이지가 그 자리에 놓인다', async () => {
  await command(/New Browser Tab|새 브라우저 탭/)
  await address().waitFor()
  expect(await placed()).toEqual([])
  await expect.poll(() => win.locator('[data-tab]').innerText()).toMatch(/^(New tab|새 탭)$/)
  // 앱이 주소를 제목으로 알려 와도 그대로여야 한다.
  await new Promise((r) => setTimeout(r, 300))
  expect(await win.locator('[data-tab]').innerText()).toMatch(/^(New tab|새 탭)$/)
  await address().fill(`${site.url}/?t=hello`)
  await address().press('Enter')
  await expect.poll(placed).toEqual([{ title: 'hello', ...(await area()) }])
  await expect.poll(() => win.locator('[data-tab] [role=tab][aria-selected=true]').innerText()).toBe('hello')
  expect((await area()).width).toBeGreaterThan(300)
  // 빈 새 탭은 뒤로 가기에 남지 않는다.
  expect(await win.locator('[data-active-pane] form button').first().isDisabled()).toBe(true)
})

test('창 크기를 바꾸면 페이지도 따라간다', async () => {
  const before = await area()
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Pitter browser')!
    // 화면이 작은 CI에서는 창이 이미 최소 크기라 더 줄지 않는다.
    w.setMinimumSize(400, 300)
    const [x, y] = w.getContentSize() as [number, number]
    w.setContentSize(x - 60, y - 50)
  })
  await expect.poll(area).not.toEqual(before)
  // 폭이 경계를 지나면 오른쪽 패널이 서랍으로 바뀌며 자리가 한 번 더 바뀐다. 비교할 때마다 자리를 다시 잰다.
  await vi.waitFor(async () => expect(await placed()).toEqual([{ title: 'hello', ...(await area()) }]), {
    timeout: 10_000,
  })
})

test('+ 메뉴를 열면 정지 화면으로 바뀌고 닫으면 돌아온다', async () => {
  await win.locator('button[aria-expanded]').first().click()
  await win.locator('[role=menu]').waitFor()
  await expect.poll(placed).toEqual([])
  await win.keyboard.press('Escape')
  await expect.poll(async () => (await placed()).length).toBe(1)
  await expect.poll(() => win.locator('[data-still]').count()).toBe(0)
})

test('Ctrl+Tab을 놓을 때 브라우저 탭을 한 번만 전환한다', async () => {
  await command(/New Browser Tab|새 브라우저 탭/)
  const selected = () => win.locator('[data-tab] [role=tab][aria-selected=true]').innerText()
  await expect.poll(selected).toMatch(/^(New tab|새 탭)$/)
  await win.keyboard.down('Control')
  try {
    await win.keyboard.press('Tab')
    await expect
      .poll(() => win.locator('[data-recent-tabs] [aria-current=true]').textContent({ timeout: 1500 }))
      .toBe('hello')
    expect(await selected()).toMatch(/^(New tab|새 탭)$/)
  } finally {
    await win.keyboard.up('Control')
  }
  await expect.poll(selected).toBe('hello')
  await win.keyboard.press('Control+Shift+Tab')
  await expect.poll(selected).toMatch(/^(New tab|새 탭)$/)
  await command(/Close Tab|탭 닫기/)
  await expect.poll(async () => (await placed()).map((p) => p.title)).toEqual(['hello'])
})
test('느린 페이지도 바로 주소와 읽는 중을 보이고, ⌘R은 Pitter 화면을 건드리지 않는다', async () => {
  await win.evaluate(() => ((window as unknown as { mark: number }).mark = 1))
  await command(/New Browser Tab|새 브라우저 탭/)
  await expect.poll(() => address().inputValue()).toBe('')
  await address().fill(`${site.url}/slow`)
  await address().press('Enter')
  await expect.poll(() => win.locator('[data-active-pane] [aria-busy=true]').count(), { timeout: 1000 }).toBe(1)
  expect(await win.locator('[data-active-pane] form input').inputValue()).toBe(`${site.url}/slow`)
  await expect.poll(async () => (await placed()).map((p) => p.title), { timeout: 5000 }).toEqual(['slow'])
  // 초점이 Pitter 화면에 있어도 보던 페이지만 다시 읽는다.
  await command(/^(Reload|새로고침)$/)
  await expect.poll(() => site.hits.filter((h) => h === '/slow').length).toBe(2)
  expect(await win.evaluate(() => (window as unknown as { mark?: number }).mark)).toBe(1)
  await command(/Close Tab|탭 닫기/)
  await expect.poll(async () => (await placed()).map((p) => p.title)).toEqual(['hello'])
})

test('에이전트 공간을 화면에서 가져와 조작하고 돌려준다', async () => {
  const id = await app.evaluate(async (_e, url) => {
    const { pitterAgents: agents } = globalThis
    const { id } = agents.create({ name: 'Check sign-in', login: 'example.com' })
    await agents.answer(id, globalThis.pitterBrowser.snapshot().spaces[0]!.ask!.id, true)
    await agents.wait(id, 0, new AbortController().signal)
    const run = agents.start(id)
    await agents.act(run.id, { open: url })
    run.end()
    agents.login(id, '127.0.0.1')
    return id
  }, `${site.url}/login?as=agent`)
  await win
    .locator('.rail')
    .getByRole('button', { name: /^Spaces/ })
    .click()
  await win.getByRole('group', { name: 'Browser spaces' }).getByText('Check sign-in').click()
  const pane = win.getByRole('region', { name: 'Check sign-in' })
  const state = () => app.evaluate(() => globalThis.pitterBrowser.snapshot().spaces[0]?.state)
  await shot('card')
  await pane
    .getByRole('group', { name: /127\.0\.0\.1/ })
    .getByRole('button', { name: 'Allow this time' })
    .click()
  await expect.poll(state).toBe('agent')
  expect(await placed()).toEqual([])
  await pane.getByRole('button', { name: 'Take over' }).click()
  await expect.poll(async () => (await placed()).map((p) => p.title)).toEqual(['login'])
  expect(await placed()).toMatchObject([await area()])
  await shot('mine')
  await address().fill(`${site.url}/?t=moved`)
  await address().press('Enter')
  await expect.poll(async () => (await placed()).map((p) => p.title)).toEqual(['moved'])
  await pane.getByRole('button', { name: /^Give back/ }).click()
  await expect.poll(placed).toEqual([])
  await expect.poll(state).toBe('agent')
  await app.evaluate((_e, i) => globalThis.pitterAgents.handoff(i, 'Please enter the code'), id)
  await pane.getByText('Please enter the code').waitFor()
  await shot('handoff')
  await pane.getByRole('button', { name: 'End space' }).click()
  await expect.poll(state).toBeUndefined()
  await expect.poll(async () => (await placed()).map((p) => p.title)).toEqual(['hello'])
})

test('krill을 한 번 더 실행해도 받던 파일을 지우지 않는다', async () => {
  const dir = join(userData, 'browser-downloads', 'sp_test')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'keep.txt'), '1')
  const again = spawn(String(electronPath), [main], {
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
    stdio: 'ignore',
  })
  await new Promise((r) => again.once('exit', r))
  expect(existsSync(join(dir, 'keep.txt'))).toBe(true)
})

test('앱을 다시 켜면 탭 주소를 복원하고, 닫으면 사라진다', async () => {
  await app.close()
  await launch()
  await expect.poll(async () => (await placed()).map((p) => p.title), { timeout: 10_000 }).toEqual(['hello'])
  await command(/Close Tab|탭 닫기/)
  await expect.poll(placed).toEqual([])
  expect(await win.locator('[data-tab]').count()).toBe(0)
  await expect
    .poll(() =>
      app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getTitle() === 'hello').length),
    )
    .toBe(0)
})

test('주소 줄의 버튼으로 요소를 고르면 보낼 글과 그림을 보여 준다', async () => {
  // 앞 시도가 그림을 못 받아 실패했으면 창과 탭이 남아 다시 해도 실패한다. 먼저 치운다.
  const left = win.getByRole('dialog', { name: 'Send element' })
  if (await left.count()) {
    await left.getByRole('button', { name: 'Cancel' }).click()
    await command(/Close Tab|탭 닫기/)
    await expect.poll(placed).toEqual([])
  }
  await command(/New Browser Tab|새 브라우저 탭/)
  await address().fill(`${site.url}/pick`)
  await address().press('Enter')
  const button = win.locator('[data-active-pane]').getByRole('button', { name: 'Pick an element to send' })
  await button.click()
  const press = (type: string) =>
    app.evaluate(({ webContents }, t) => {
      const { debugger: dbg } = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pick'))!
      const button = t === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }
      return dbg.sendCommand('Input.dispatchMouseEvent', { type: t, x: 100, y: 70, ...button }).then(() => '', String)
    }, type)
  await new Promise((r) => setTimeout(r, 700))
  await shot('pick-on')
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await press(type)
  const dialog = win.getByRole('dialog', { name: 'Send element' })
  await dialog.waitFor()
  expect(await dialog.getByLabel('Text to send').innerText()).toContain('#buy')
  // 고르는 동안의 강조 색이 그림에 남지 않는다. 화면 색 프로필에 따라 순색도 조금 다르다.
  const [r, g, b] = await dialog.locator('img').evaluate(async (i: HTMLImageElement) => {
    await i.decode()
    const c = Object.assign(document.createElement('canvas'), { width: i.naturalWidth, height: i.naturalHeight })
    const x = c.getContext('2d')!
    x.drawImage(i, 0, 0)
    return [...x.getImageData(c.width / 2, Math.floor(c.height * 0.2), 1, 1).data]
  })
  expect({ red: r! > 120, green: g! < 60, blue: b! < 60 }, `${r},${g},${b}`).toEqual({
    red: true,
    green: true,
    blue: true,
  })
  // 창이 페이지에 가리지 않는다.
  await expect.poll(placed).toEqual([])
  await shot('pick-dialog')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect.poll(async () => (await placed()).length).toBe(1)
  expect(await button.getAttribute('aria-pressed')).toBe('false')
})
