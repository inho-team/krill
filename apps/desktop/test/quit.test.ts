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
    const exited = new Promise<string>((r) => proc.once('exit', () => r('꺼짐')))
    await before?.(app)
    if (quit) void app.evaluate(({ app: a }) => a.quit()).catch(() => {})
    return await Promise.race([exited, new Promise((r) => setTimeout(r, 5000, '멈춤'))])
  } finally {
    if (proc.exitCode === null) proc.kill('SIGKILL')
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
}
const tmp = () => mkdtempSync(join(tmpdir(), 'krill-quit-test-'))

test('창이 열린 채 끝내도 앱이 꺼진다', async () => {
  expect(await quits(tmp())).toBe('꺼짐')
})

test('키체인 확인 창에 답하지 않은 채 끝내도 앱이 꺼진다', async () => {
  const dir = tmp()
  // 저장한 로그인을 여는 일이 끝나지 않는다.
  writeFileSync(join(dir, 'browser-login'), 'x')
  // 키체인을 기다리는 작업처럼, Electron이 끝나기를 기다리는 네이티브 작업을 붙잡아 둔다(읽는 쪽이 없는 FIFO).
  const fifo = join(dir, 'fifo')
  execFileSync('mkfifo', [fifo])
  const stuck = (app: ElectronApplication) =>
    app.evaluate(({ netLog }, path) => {
      // 첫 탭을 열 때 저장한 로그인을 연다.
      globalThis.pitterBrowser.openMine('https://krill.invalid')
      void netLog.startLogging(path).catch(() => {})
    }, fifo)
  expect(await quits(dir, { PITTER_TEST_CIPHER: '600000' }, stuck)).toBe('꺼짐')
})

test.for(['닫은 뒤', '연 채'])('에이전트 공간을 %s 끝내도 앱이 꺼진다', async (when) => {
  const site = await startSite()
  const used = (app: ElectronApplication) =>
    app.evaluate(
      async (_e, a) => {
        const { pitterAgents: agents } = globalThis
        const { id } = agents.create({ name: '시험' })
        await agents.act(agents.start(id).id, { open: a.url })
        if (a.close) await agents.finish(id)
      },
      { url: `${site.url}/form`, close: when === '닫은 뒤' },
    )
  try {
    expect(await quits(tmp(), {}, used)).toBe('꺼짐')
  } finally {
    await site.close()
  }
})

/** 저장하지 않은 글이 있는 창. 물으면 답을 미뤄 두고, 시험이 answer로 답한다. */
async function unsaved(app: ElectronApplication) {
  const page = await app.firstWindow()
  // 편집기가 거는 것과 같은 확인. 브라우저는 사용자가 한 번이라도 누른 화면에서만 묻는다.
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
      throw new Error('서버를 멈추는 창이다')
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
    /** 화면이 막은 횟수. 막았다는 소식은 화면을 거쳐 늦게 온다. */
    blocked: (n: number) =>
      expect.poll(() => app.evaluate(() => (globalThis as unknown as { blocked: number }).blocked)).toBe(n),
    answer: (n: number) =>
      app.evaluate((_e, a) => (globalThis as unknown as { answer: (n: number) => void }).answer(a), n),
  }
}

test('저장하지 않은 글이 있으면 끝내기 전에 묻고, 돌아가기를 고르면 남는다', async () => {
  const asked = async (app: ElectronApplication) => {
    const t = await unsaved(app)
    await app.evaluate(({ app: a }) => a.quit())
    await t.asks(1)
    // 답을 기다리는 동안에도 서버는 일한다.
    expect(await t.page.evaluate(() => fetch('/').then((r) => r.status))).toBe(200)
    await t.answer(1)
    // 느린 기기에서는 화면이 제목을 달기 전에 여기 닿는다. 창이 남아 제목이 달리는지 기다려 본다.
    await expect.poll(() => t.page.title()).toBeTruthy()
    // 다시 끝내면 다시 묻는다. 버린다고 하면 끝난다.
    await app.evaluate(({ app: a }) => a.quit())
    await t.asks(2)
    void t.answer(0).catch(() => {})
  }
  // 버리기를 고른 것만으로 꺼져야 하므로, 여기서는 다시 끝내지 않는다.
  expect(await quits(tmp(), {}, asked, false)).toBe('꺼짐')
})

test('저장하지 않은 글을 버린다고 하면 막힌 새로고침이나 닫기를 이어서 한다', async () => {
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
    // 새로고침을 묻는 사이 닫으면, 한 번만 묻고 닫는다.
    await act('reload')
    await again.asks(1)
    await act('close')
    await again.blocked(2)
    await again.answer(0)
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0)
    await again.asks(1)
  }
  expect(await quits(tmp(), {}, asked)).toBe('꺼짐')
})

test('답이 없는 기기의 페이지를 여는 중에 끝내도 앱이 꺼진다', async () => {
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
  expect(await quits(tmp(), {}, opening)).toBe('꺼짐')
})
