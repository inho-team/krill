import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'

// 채팅 그림의 틀이 스스로 다른 주소로 가는 것을 앱이 막는지 본다.
// 화면의 CSP(frame-src)를 일부러 빼서 앱 쪽 차단만 시험한다. CSP는 apps/web/e2e/visual-attack.spec.ts가 본다.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let userData: string

beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'krill-desktop-visual-'))
  app = await electron.launch({
    args: [main],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
}, 60_000)

afterAll(async () => {
  await app?.close()
  rmSync(userData, { recursive: true, force: true })
})

test('그림의 틀은 다른 주소로 가지 못하고, 그림은 그대로 뜬다', { timeout: 60_000 }, async () => {
  const win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
  const home = new URL(win.url()).origin
  const out: string[] = []
  await app.context().route(/evil\.test/, (r) => {
    out.push(r.request().url())
    return r.fulfill({ contentType: 'text/html', body: 'ESCAPED' })
  })
  await app.context().route(`${home}/?*`, async (r) => {
    const page = await r.fetch()
    const body = (await page.text()).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '')
    expect(body).not.toContain('frame-src')
    return r.fulfill({ response: page, body })
  })
  await app.evaluate(({ shell }) => {
    const g = globalThis as { opened?: string[] }
    g.opened = []
    shell.openExternal = async (url) => void g.opened!.push(url)
  })
  for (const attack of [
    `<script>location.href = 'https://evil.test/nav'</script>`,
    `<script>location.href = 'data:text/html,ESCAPED'</script>`,
    `<meta http-equiv="refresh" content="0;url=https://evil.test/refresh">`,
  ]) {
    const visual = `<p>그림</p>${attack}`
    await win.addInitScript((html) => {
      Object.assign(window, { pitterMockVisual: { ok: true, html, isolated: false, links: [] } })
    }, visual)
    await win.goto(`${home}/?mock=1&lang=ko&chat=attack`)
    await win.locator('.rail').getByRole('button', { name: /^Bots/ }).click()
    await win.locator('[data-member="m1"] button').first().click()
    await win.waitForSelector('iframe')
    await win.waitForTimeout(1200)
    const frame = win.frames().find((f) => f !== win.mainFrame())!
    expect(await frame.locator('p').textContent(), attack).toBe('그림')
  }
  expect(out).toEqual([])
  expect(new URL(win.url()).origin).toBe(home)
  expect(await app.evaluate(() => (globalThis as { opened?: string[] }).opened)).toEqual([])
})
