import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { startSite } from './site.js'

// 로그인 복사와 저장. 시험 사이트의 가짜 로그인만 쓰고 키체인은 부르지 않는다.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let userData: string
let site: Awaited<ReturnType<typeof startSite>>
let other: string

const launch = async (cipher = '1') => {
  app = await electron.launch({
    args: [main],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1', PITTER_TEST_CIPHER: cipher },
  })
  await (await app.firstWindow()).waitForSelector('.titlebar-left', { timeout: 30_000 })
}
beforeAll(async () => {
  site = await startSite()
  other = site.url.replace('127.0.0.1', 'localhost')
  userData = mkdtempSync(join(tmpdir(), 'krill-browser-test-'))
  await launch()
})
afterAll(async () => {
  await app?.close()
  await site?.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

/** 내 탭으로 열고 제목을 읽은 뒤 닫는다. */
async function mine(url: string) {
  const id = await app.evaluate((_e, u) => globalThis.pitterBrowser.openMine(u).id, url)
  const page = () => app.evaluate((_e, i) => globalThis.pitterBrowser.snapshot().pages.find((p) => p.id === i), id)
  await expect.poll(async () => (await page())?.loading).toBe(false)
  const title = (await page())!.title
  await app.evaluate((_e, i) => globalThis.pitterBrowser.closePage(i), id)
  return title
}
const create = () => app.evaluate(() => globalThis.pitterAgents.create({ name: '시험' }).id)
/** 공간에서 주소를 열고 제목을 읽는다. */
const look = (id: string, url: string) =>
  app.evaluate(
    async (_e, a) => {
      const { pitterAgents: agents } = globalThis
      const run = agents.start(a.id)
      try {
        const { page } = await agents.act(run.id, { open: a.url })
        const r = await agents.act(run.id, { page: page!, action: { do: 'evaluate', code: 'document.title' } })
        await agents.act(run.id, { close: page! })
        return String(r.receipt.value)
      } finally {
        run.end()
      }
    },
    { id, url },
  )
const approve = (id: string, target: string) =>
  app.evaluate(
    async (_e, a) => {
      const { pitterAgents: agents, pitterBrowser: browser } = globalThis
      agents.login(a.id, a.target)
      await agents.answer(a.id, browser.snapshot().spaces.find((s) => s.id === a.id)!.ask!.id, true)
      return (await agents.wait(a.id, 0, new AbortController().signal)).answer
    },
    { id, target },
  )
const finish = (id: string) => app.evaluate((_e, i) => globalThis.pitterAgents.finish(i), id)

test('승인한 사이트의 로그인만, 승인한 공간에만 들어간다', async () => {
  await mine(`${site.url}/login?as=alice`)
  await mine(`${other}/login?as=bob`)
  const [a, b] = [await create(), await create()]
  expect(await look(a, `${site.url}/me`)).toBe('없음 없음')
  const hits = site.hits.length
  expect(await approve(a, site.url)).toEqual({ kind: 'login', site: '127.0.0.1', empty: false })
  // 복사하면서 사이트를 부르지 않는다.
  expect(site.hits.length).toBe(hits)
  expect(await look(a, `${site.url}/me`)).toBe('alice alice')
  expect(await look(a, `${other}/me`)).toBe('없음 없음')
  expect(await look(b, `${site.url}/me`)).toBe('없음 없음')
  // 공간에서 바뀐 로그인은 내 브라우저로 돌아오지 않는다.
  await look(a, `${site.url}/login?as=mallory`)
  expect(await mine(`${site.url}/me`)).toBe('alice alice')
  expect(await approve(b, 'https://none.example')).toMatchObject({ empty: true })
  await finish(a)
  await finish(b)
})

test('돌려줄 때 고른 사이트만 내 브라우저에 저장한다', async () => {
  const id = await create()
  await app.evaluate(
    async (_e, a) => {
      const { pitterAgents: agents } = globalThis
      const run = agents.start(a.id)
      await agents.act(run.id, { open: `${a.other}/login?as=carol` })
      await agents.act(run.id, { open: `${a.url}/login?as=dave` })
      run.end()
      await agents.take(a.id)
      await agents.giveBack(a.id, 'localhost')
    },
    { id, other, url: site.url },
  )
  expect(await mine(`${other}/me`)).toBe('carol carol')
  expect(await mine(`${site.url}/me`)).toBe('alice alice')
  await finish(id)
})

test('껐다 켜도 내 로그인이 남고, 파일에 값이 그대로 보이지 않는다', async () => {
  await app.close()
  const file = join(userData, 'browser-login')
  expect(statSync(file).mode & 0o777).toBe(0o600)
  expect(readFileSync(file).toString('latin1')).not.toMatch(/alice|carol|localhost/)
  await launch()
  expect(await mine(`${site.url}/me`)).toBe('alice alice')
  expect(await mine(`${other}/me`)).toBe('carol carol')
  // 다시 켠 뒤 열지 않은 사이트도 나눠 줄 수 있다.
  await app.close()
  await launch()
  const id = await create()
  await approve(id, other)
  expect(await look(id, `${other}/me`)).toBe('carol carol')
  await finish(id)
}, 60_000)

/** 내 탭을 열어 둔 채 그 안에서 실행한다. */
const inMine = (url: string, code: string) =>
  app.evaluate(
    async ({ webContents }, a) => {
      const { id } = globalThis.pitterBrowser.openMine(a.url)
      const page = () => globalThis.pitterBrowser.snapshot().pages.find((p) => p.id === id)!
      while (page().loading) await new Promise((r) => setTimeout(r, 20))
      // 열 때의 저장이 끝난 뒤에 바꾼다.
      await new Promise((r) => setTimeout(r, 2500))
      const wc = webContents.getAllWebContents().find((w) => w.getURL() === a.url)!
      void wc.executeJavaScript(a.code).catch(() => {})
      await new Promise((r) => setTimeout(r, 100))
      return id
    },
    { url, code },
  )
const restart = async (cipher?: string) => {
  await app.close()
  await launch(cipher)
}

test('내 탭을 열지 않고 저장한 로그인도 껐다 켠 뒤 남는다', async () => {
  await restart()
  const id = await create()
  await app.evaluate(
    async (_e, a) => {
      const { pitterAgents: agents } = globalThis
      const run = agents.start(a.id)
      await agents.act(run.id, { open: `${a.other}/login?as=erin` })
      run.end()
      await agents.take(a.id)
      await agents.giveBack(a.id, 'localhost')
    },
    { id, other },
  )
  await restart()
  expect(await mine(`${other}/me`)).toBe('erin erin')
}, 60_000)

test('페이지를 옮기지 않고 바뀐 localStorage도 끌 때 저장한다', async () => {
  await inMine(`${site.url}/me`, "localStorage.token = 'frank'")
  await restart()
  expect(await mine(`${site.url}/me`)).toBe('alice frank')
}, 60_000)

test('멈춘 탭이 있어도 다른 로그인은 저장한다', async () => {
  const stuck = await inMine(`${site.url}/?t=stuck`, 'for (;;);')
  await mine(`${other}/login?as=grace`)
  const file = join(userData, 'browser-login')
  const text = () => Buffer.from(readFileSync(file).map((b) => b ^ 0x5a)).toString()
  await expect.poll(text, { timeout: 8000 }).toContain('grace')
  await app.evaluate(({ webContents }, i) => {
    for (const w of webContents.getAllWebContents()) if (w.getURL().includes('t=stuck')) w.forcefullyCrashRenderer()
    globalThis.pitterBrowser.closePage(i)
  }, stuck)
}, 60_000)

test('키가 늦게 열리는 동안 쓴 사이트도 저장한 값을 잃지 않는다', async () => {
  await restart('4000')
  // 1.5초 뒤 로그인 없이 먼저 열린다.
  await app.evaluate(async ({ webContents }, url) => {
    const { id } = globalThis.pitterBrowser.openMine(url)
    while (globalThis.pitterBrowser.snapshot().pages.find((p) => p.id === id)!.loading)
      await new Promise((r) => setTimeout(r, 20))
    const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)!
    await wc.executeJavaScript("if (localStorage.token) throw new Error('이미 열렸다'); localStorage.theme = 'dark'")
    globalThis.pitterBrowser.closePage(id)
  }, `${other}/me`)
  await new Promise((r) => setTimeout(r, 4000))
  await restart()
  expect(await mine(`${other}/me`)).toBe('grace grace')
}, 60_000)
