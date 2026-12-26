import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { spawn } from 'node:child_process'
import electronPath from 'electron'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { startSite } from './site.js'

// From menu commands to where the page is placed, checks that the screen and app are really connected.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let win: Page
let userData: string
let site: Awaited<ReturnType<typeof startSite>>

const launch = async () => {
  app = await electron.launch({
    // Always show scrollbars, as on computers with a mouse. The picked box was once off by their width.
    args: [main, '--lang=en', '-AppleShowScrollBars', 'Always'],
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

/** With PITTER_SHOTS, saves screenshots in that folder. They are not committed. */
const shot = async (name: string) => {
  if (process.env.PITTER_SHOTS) await win.screenshot({ path: join(process.env.PITTER_SHOTS, `${name}.png`) })
}
const address = () => win.locator('[data-active-pane] form input')
/** Pages placed in the window (title and bounds). */
const placed = () =>
  app.evaluate(({ BrowserWindow }) =>
    // Leave out the transparent window that holds agent pages.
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

test('typing an address in a tab opened with ⌘⇧B places the page there', async () => {
  await command(/New Browser Tab|새 브라우저 탭/)
  await address().waitFor()
  expect(await placed()).toEqual([])
  await expect.poll(() => win.locator('[data-tab]').innerText()).toMatch(/^(New tab|새 탭)$/)
  // It must stay even if the app reports the address as the title.
  await new Promise((r) => setTimeout(r, 300))
  expect(await win.locator('[data-tab]').innerText()).toMatch(/^(New tab|새 탭)$/)
  await address().fill(`${site.url}/?t=hello`)
  await address().press('Enter')
  await expect.poll(placed).toEqual([{ title: 'hello', ...(await area()) }])
  await expect.poll(() => win.locator('[data-tab] [role=tab][aria-selected=true]').innerText()).toBe('hello')
  expect((await area()).width).toBeGreaterThan(300)
  // The empty new tab does not stay in the back history.
  expect(await win.locator('[data-active-pane] form button').first().isDisabled()).toBe(true)
})

test('the page follows when the window is resized', async () => {
  const before = await area()
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Pitter browser')!
    // On CI with a small screen the window is already at its minimum size and does not shrink.
    w.setMinimumSize(400, 300)
    const [x, y] = w.getContentSize() as [number, number]
    w.setContentSize(x - 60, y - 50)
  })
  await expect.poll(area).not.toEqual(before)
  // When the width crosses a breakpoint, the right panel becomes a drawer and the place changes once more. Measure again for each comparison.
  await vi.waitFor(async () => expect(await placed()).toEqual([{ title: 'hello', ...(await area()) }]), {
    timeout: 10_000,
  })
})

test('does not cover the chat, and choosing a tab places the page there', async () => {
  await win.evaluate(async () => {
    const { sessionToken } = (window as unknown as { pitter: { sessionToken: string } }).pitter
    await fetch('/api/v1/members', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionToken}` },
      body: JSON.stringify({ name: 'Mina', engine: 'claude' }),
    })
  })
  await win.locator('.ch-row').filter({ hasText: 'Mina' }).click()
  await win.locator('.room-compose').waitFor()
  // Pages are painted separately above the window, so they must be moved away.
  await expect.poll(placed).toEqual([])
  await command(/New Browser Tab|새 브라우저 탭/)
  await address().waitFor()
  await win.locator('[data-tab]').last().locator('.tab-close').click()
  await win.locator('[data-tab]').first().click()
  await vi.waitFor(async () => expect(await placed()).toEqual([{ title: 'hello', ...(await area()) }]), {
    timeout: 10_000,
  })
  await shot('channels-browser')
  // Opening a DM now leaves a tab. Close it before testing the browser-only tab order.
  const dm = win.locator('[data-tab]').filter({ hasText: 'Mina' })
  await dm.getByRole('tab').click()
  await dm.locator('.tab-close').click()
  await expect.poll(() => win.locator('[data-tab]').allInnerTexts()).toEqual(['hello'])
})

test('opening the + menu switches to a still image, and closing it switches back', async () => {
  await win.getByRole('button', { name: 'New tab', exact: true }).click()
  await win.locator('[role=menu]').waitFor()
  await expect.poll(placed).toEqual([])
  await win.keyboard.press('Escape')
  await expect.poll(async () => (await placed()).length).toBe(1)
  await expect.poll(() => win.locator('[data-still]').count()).toBe(0)
})

test('switches browser tabs only once, when Ctrl+Tab is released', async () => {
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
test('a slow page shows its address and loading at once, and ⌘R leaves the Pitter screen alone', async () => {
  await win.evaluate(() => ((window as unknown as { mark: number }).mark = 1))
  await command(/New Browser Tab|새 브라우저 탭/)
  await expect.poll(() => address().inputValue()).toBe('')
  await address().fill(`${site.url}/slow`)
  await address().press('Enter')
  await expect.poll(() => win.locator('[data-active-pane] [aria-busy=true]').count(), { timeout: 1000 }).toBe(1)
  expect(await win.locator('[data-active-pane] form input').inputValue()).toBe(`${site.url}/slow`)
  await expect.poll(async () => (await placed()).map((p) => p.title), { timeout: 5000 }).toEqual(['slow'])
  // Even with focus on the Pitter screen, only the page being viewed reloads.
  await command(/^(Reload|새로고침)$/)
  await expect.poll(() => site.hits.filter((h) => h === '/slow').length).toBe(2)
  expect(await win.evaluate(() => (window as unknown as { mark?: number }).mark)).toBe(1)
  await command(/Close Tab|탭 닫기/)
  await expect.poll(async () => (await placed()).map((p) => p.title)).toEqual(['hello'])
})

test('takes over an agent space on screen, controls it, and gives it back', async () => {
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
  await win.locator('.rail').getByRole('button', { name: 'Channels', exact: true }).click()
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

test('launching krill once more does not delete files being downloaded', async () => {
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

test('restores tab addresses after a restart, and closed tabs are gone', async () => {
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

test('a picked element gets a card, notes are numbered, and the text and images to send are shown together', async () => {
  await command(/New Browser Tab|새 브라우저 탭/)
  await address().fill(`${site.url}/pick`)
  await address().press('Enter')
  const pane = win.locator('[data-active-pane]')
  const button = pane.getByRole('button', { name: 'Pick an element to send' })
  await button.click()
  /** Presses once ready to pick. The debugger attaches after the previous picking and numbering end. */
  const pick = async (x: number, y: number, shift = false) => {
    await expect.poll(async () => (await placed()).length).toBe(1)
    await expect.poll(() => button.getAttribute('aria-pressed')).toBe('true')
    await new Promise((r) => setTimeout(r, 700))
    const key = (type: 'keyDown' | 'keyUp') =>
      app.evaluate(
        ({ webContents }, t) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().endsWith('/pick'))!
            .sendInputEvent({ type: t, keyCode: 'Shift', modifiers: t === 'keyDown' ? ['shift'] : [] }),
        type,
      )
    if (shift) await key('keyDown')
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
      await app.evaluate(
        ({ webContents }, p) => {
          const { debugger: dbg } = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pick'))!
          return dbg.sendCommand('Input.dispatchMouseEvent', p).then(() => '', String)
        },
        { type, x, y, ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }) },
      )
    if (shift) await key('keyUp')
  }
  /** Positions of the numbers painted on the page. The numbers are blue. */
  const blue = (at: { x: number; y: number }, name?: string) =>
    app.evaluate(
      async ({ webContents }, o) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pick'))!
        const im = await wc.capturePage()
        const { width, height } = im.getSize()
        const k = width / (await wc.executeJavaScript('innerWidth'))
        const px = im.toBitmap({ scaleFactor: 1 })
        const real = Math.round(Math.sqrt(px.length / 4 / width / height))
        const i = (Math.round(o.at.y * k * real) * width * real + Math.round(o.at.x * k * real)) * 4
        if (o.path) process.getBuiltinModule('node:fs').writeFileSync(o.path, im.toPNG())
        const [b, , r] = px.subarray(i, i + 3)
        return b! > 180 && r! < 110
      },
      { at, path: name && process.env.PITTER_SHOTS ? join(process.env.PITTER_SHOTS, `${name}.png`) : '' },
    )
  await pick(100, 70)
  const card = win.getByRole('group', { name: 'Write a note' })
  await card.waitFor()
  // The card is not hidden by the page.
  await expect.poll(placed).toEqual([])
  expect(await card.innerText()).toContain('button Buy')
  const [box, red] = [(await card.boundingBox())!, (await win.locator('.browser-note-box').boundingBox())!]
  expect([Math.round(red.width), Math.round(red.height)]).toEqual([200, 60])
  expect(box.y).toBeGreaterThan(red.y + red.height)
  // The still image sits exactly where the page was.
  const over = (await win.locator('.browser-note-over').boundingBox())!
  expect([Math.round(red.x - over.x), Math.round(red.y - over.y)]).toEqual([40, 40])
  await shot('note-card')
  // With nowhere further out it stays, and from inside it goes outward.
  await card.getByLabel('Message').fill('Make it blue')
  await card.getByRole('button', { name: /^Add ⌘/ }).click()
  // The number is attached at the bottom center of the element. Look at its left edge to avoid the digit.
  await expect.poll(() => blue({ x: 133, y: 100 })).toBe(true)
  // Next, pick inside a cross-origin iframe and a form as well.
  await pick(100, 280, true)
  await win.getByText('1 selected').waitFor()
  await pick(560, 280)
  await card.waitFor()
  await shot('note-card-many')
  // The still image behind the card has no numbers attached to the page. Look where the first note's number was.
  const behind = await win.locator('.browser-note-over > img').evaluate(async (i: HTMLImageElement) => {
    await i.decode()
    const c = Object.assign(document.createElement('canvas'), { width: i.naturalWidth, height: i.naturalHeight })
    const x = c.getContext('2d')!
    x.drawImage(i, 0, 0)
    const k = i.naturalWidth / i.getBoundingClientRect().width
    return [...x.getImageData(Math.round(133 * k), Math.round(104 * k), 1, 1).data]
  })
  expect(behind[0]).toBeGreaterThan(200)
  expect(await card.locator('header div > span').count()).toBeGreaterThan(1)
  await card.getByRole('button', { name: 'Select parent element' }).click()
  await card.getByLabel('Message').fill('Line these up')
  await card.getByRole('radio', { name: 'Question' }).click()
  await card.getByRole('button', { name: /^Add ⌘/ }).click()
  await expect.poll(() => blue({ x: 113, y: 300 }, 'note-pins')).toBe(true)
  // It follows scrolling, and after a reload it is found by selector and attached again.
  const js = (code: string) =>
    app.evaluate(
      ({ webContents }, c) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL().endsWith('/pick'))!
          .executeJavaScript(c),
      code,
    )
  await js('scrollTo(0, 50)')
  await expect.poll(() => blue({ x: 133, y: 50 })).toBe(true)
  await expect.poll(() => button.getAttribute('aria-pressed')).toBe('true')
  await win.keyboard.press('Escape')
  await expect.poll(() => button.getAttribute('aria-pressed')).toBe('false')
  await js('scrollTo(0, 0); location.reload()')
  await expect.poll(() => blue({ x: 133, y: 100 }), { timeout: 10_000 }).toBe(true)
  // If a reload removes the iframe while the numbering command is in it, the next number still attaches.
  await button.click()
  await expect.poll(() => button.getAttribute('aria-pressed')).toBe('true')
  await js('window.before = true')
  await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pick'))!
    const dbg = wc.debugger
    const send = dbg.sendCommand.bind(dbg)
    dbg.sendCommand = (method, params, sessionId) => {
      if (!sessionId || method !== 'Page.getFrameTree') return send(method, params, sessionId)
      dbg.sendCommand = send
      const held = send('Runtime.evaluate', { expression: 'new Promise(() => {})', awaitPromise: true }, sessionId)
      wc.reload()
      return held
    }
  })
  await win.keyboard.press('Escape')
  await expect.poll(() => js('window.before === undefined'), { timeout: 10_000 }).toBe(true)
  await expect.poll(() => blue({ x: 133, y: 100 }), { timeout: 10_000 }).toBe(true)
  // The page's code cannot see the contents of the numbers.
  expect(await js('document.documentElement.lastElementChild.shadowRoot')).toBeNull()

  await pane.getByRole('button', { name: 'Notes 2' }).click()
  const dialog = win.getByRole('dialog', { name: 'Send element' })
  const text = await dialog.getByLabel('Text to send').innerText()
  expect(text).toMatch(/## 1\. Make it blue[^]*#buy[^]*## 2\. Line these up[^]*pick-inner[^]*#in/)
  // The picking highlight and numbers do not stay in the image. Pure colors also differ slightly by display profile.
  const [r, g, b] = await dialog
    .locator('img')
    .first()
    .evaluate(async (i: HTMLImageElement) => {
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
  await shot('pick-dialog')
  while (await dialog.count()) await dialog.getByRole('button', { name: 'Delete note' }).first().click()
  await expect.poll(async () => (await placed()).length).toBe(1)
  await expect.poll(() => blue({ x: 133, y: 100 })).toBe(false)
}, 60_000)
