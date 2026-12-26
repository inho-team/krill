import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { startSite } from './site.js'

const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))

async function quits(
  dir: string,
  env: Record<string, string> = {},
  before?: (app: ElectronApplication) => Promise<void>,
  quit = true,
) {
  const app = await electron.launch({
    args: [main],
    env: { ...process.env, PITTER_USER_DATA: dir, PITTER_TEST_HIDDEN: '1', ...env },
  })
  const proc = app.process()
  try {
    await (await app.firstWindow()).waitForSelector('.titlebar-left')
    const exited = new Promise<string>((r) => proc.once('exit', () => r('exited')))
    await before?.(app)
    if (quit) void app.evaluate(({ app: a }) => a.quit()).catch(() => {})
    return await Promise.race([exited, new Promise((r) => setTimeout(r, 5000, 'hung'))])
  } finally {
    if (proc.exitCode === null) proc.kill('SIGKILL')
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
}
const tmp = () => mkdtempSync(join(tmpdir(), 'krill-quit-test-'))

test('the app quits with a window open', async () => {
  expect(await quits(tmp())).toBe('exited')
})

test('the app quits without an answer to the keychain dialog', async () => {
  const dir = tmp()
  // Opening saved logins never finishes.
  writeFileSync(join(dir, 'browser-login'), 'x')
  // Hold a native task that Electron waits for on exit, like one waiting for the keychain (a FIFO with no reader).
  const fifo = join(dir, 'fifo')
  execFileSync('mkfifo', [fifo])
  const stuck = (app: ElectronApplication) =>
    app.evaluate(({ netLog }, path) => {
      // Opening the first tab opens saved logins.
      globalThis.pitterBrowser.openMine('https://krill.invalid')
      void netLog.startLogging(path).catch(() => {})
    }, fifo)
  expect(await quits(dir, { PITTER_TEST_CIPHER: '600000' }, stuck)).toBe('exited')
})

test.for(['after closing it', 'while it is open'])('the app quits with an agent space, %s', async (when) => {
  const site = await startSite()
  const used = (app: ElectronApplication) =>
    app.evaluate(
      async (_e, a) => {
        const { pitterAgents: agents } = globalThis
        const { id } = agents.create({ name: 'Test' })
        await agents.act(agents.start(id).id, { open: a.url })
        if (a.close) await agents.finish(id)
      },
      { url: `${site.url}/form`, close: when === 'after closing it' },
    )
  try {
    expect(await quits(tmp(), {}, used)).toBe('exited')
  } finally {
    await site.close()
  }
})

/** A window with unsaved text. When asked, the answer is held until the test answers with answer. */
async function unsaved(app: ElectronApplication) {
  const page = await app.firstWindow()
  // The same check the editor uses. Browsers ask only on a screen the user has pressed at least once.
  await page.evaluate(() => {
    Object.assign(window, { draft: true })
    window.addEventListener(
      'beforeunload',
      (e) => (window as unknown as { draft: boolean }).draft && e.preventDefault(),
    )
  })
  await page.mouse.click(400, 400)
  await app.evaluate(({ dialog, BrowserWindow }) => {
    const g = globalThis as unknown as { asks: number; blocked?: number; answer: (n: number) => void }
    g.asks = 0
    if (g.blocked === undefined)
      BrowserWindow.getAllWindows()[0]!.webContents.on('will-prevent-unload', () => void g.blocked!++)
    g.blocked = 0
    dialog.showMessageBoxSync = () => {
      throw new Error('This dialog stops the server')
    }
    dialog.showMessageBox = (() => {
      g.asks++
      return new Promise((r) => (g.answer = (response) => r({ response, checkboxChecked: false })))
    }) as unknown as typeof dialog.showMessageBox
  })
  return {
    page,
    asks: (n: number) =>
      expect.poll(() => app.evaluate(() => (globalThis as unknown as { asks: number }).asks)).toBe(n),
    /** How many times the screen blocked it. The news arrives late, through the screen. */
    blocked: (n: number) =>
      expect.poll(() => app.evaluate(() => (globalThis as unknown as { blocked: number }).blocked)).toBe(n),
    answer: (n: number) =>
      app.evaluate((_e, a) => (globalThis as unknown as { answer: (n: number) => void }).answer(a), n),
  }
}

test('asks before quitting with unsaved text, and stays if Go Back is chosen', async () => {
  const asked = async (app: ElectronApplication) => {
    const t = await unsaved(app)
    await app.evaluate(({ app: a }) => a.quit())
    await t.asks(1)
    // The server works even while waiting for the answer.
    expect(await t.page.evaluate(() => fetch('/').then((r) => r.status))).toBe(200)
    await t.answer(1)
    // On a slow machine this is reached before the screen sets the title. Wait and see that the window remains and gets its title.
    await expect.poll(() => t.page.title()).toBeTruthy()
    // Quitting again asks again. Choosing to discard quits.
    await app.evaluate(({ app: a }) => a.quit())
    await t.asks(2)
    void t.answer(0).catch(() => {})
  }
  // Choosing discard alone must quit the app, so do not quit again here.
  expect(await quits(tmp(), {}, asked, false)).toBe('exited')
})

test('discarding unsaved text continues the blocked reload or close', async () => {
  const asked = async (app: ElectronApplication) => {
    const t = await unsaved(app)
    const act = (what: 'reload' | 'close') =>
      app.evaluate(({ BrowserWindow }, a) => {
        const w = BrowserWindow.getAllWindows()[0]!
        if (a === 'reload') w.webContents.reload()
        else w.close()
      }, what)
    const draft = () => t.page.evaluate(() => (window as unknown as { draft?: boolean }).draft ?? null)
    await act('reload')
    await t.asks(1)
    await t.answer(1)
    expect(await draft()).toBe(true)
    await act('reload')
    await t.asks(2)
    await t.answer(0)
    await expect.poll(() => draft().catch(() => true)).toBe(null)

    const again = await unsaved(app)
    // Closing while asking about a reload asks only once and then closes.
    await act('reload')
    await again.asks(1)
    await act('close')
    await again.blocked(2)
    await again.answer(0)
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0)
    await again.asks(1)
  }
  expect(await quits(tmp(), {}, asked)).toBe('exited')
})

test('the app quits while opening a page of a device that does not answer', async () => {
  const opening = async (app: ElectronApplication) => {
    await app.evaluate(() => {
      const { opts } = (
        globalThis.pitterBrowser as unknown as {
          opts: { routes: { opts: { remote: (id: string) => boolean; open: () => Promise<never> } } }
        }
      ).opts.routes
      const g = globalThis as unknown as { asked?: boolean }
      opts.remote = (id) => id === 'far'
      opts.open = () => {
        g.asked = true
        return new Promise(() => {})
      }
      globalThis.pitterBrowser.openMine('https://localhost:3000/', { host: 'far' })
    })
    await expect
      .poll(() => app.evaluate(() => (globalThis as unknown as { asked?: boolean }).asked), { timeout: 10_000 })
      .toBe(true)
  }
  expect(await quits(tmp(), {}, opening)).toBe('exited')
})
