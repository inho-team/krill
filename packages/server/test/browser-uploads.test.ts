import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { AttachOptions } from '@pitter/browser'
import type { BrowserPrompt } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { HeldFiles } from '../src/agents/agent-files.js'
import { BrowserAgents } from '../src/browser/browser-agent.js'
import { LentTabs } from '../src/browser/browser-lent.js'
import { BrowserScreens } from '../src/browser/browser-screen.js'
import { BrowserUploads } from '../src/browser/browser-uploads.js'
import { BrowserService } from '../src/browser/browser.js'
import { fakeBrowser } from './fake-browser.js'

async function rig() {
  const store = { getSetting: <T>(_k: string, f: T) => f, setSetting: () => {} }
  const browser = new BrowserService({ store, host: fakeBrowser().host, pitterPorts: () => [] })
  const dir = join(mkdtempSync(join(tmpdir(), 'pitter-up-')), 'browser-uploads')
  mkdirSync(dir)
  writeFileSync(join(dir, 'old'), '앞서 남은 것')
  const held = new HeldFiles()
  const opts: AttachOptions[] = []
  const lent = new LentTabs(browser, {
    attach: async (_c, o) => {
      opts.push(o)
      const none = async () => undefined
      return { control: none, input: () => {}, pickAt: none, stepAt: none, dispose: () => {} }
    },
  })
  const uploads = new BrowserUploads(browser, dir, (ids) => held.take(ids))
  const screens = new BrowserScreens(browser, new BrowserAgents({ browser, store }), lent, uploads)
  const { id } = browser.openMine('example.com')
  await lent.take(id, 'phone')
  await expect.poll(() => opts.length).toBe(1)
  const view = (files: boolean) => {
    const seen: unknown[] = []
    let now: BrowserPrompt | null = null
    const s = screens.attach(
      id,
      {
        frame: () => {},
        message: (m) => {
          seen.push(m)
          if (m.type === 'prompt') now = m.prompt
        },
        bufferedAmount: () => 0,
        gone: () => {},
        files,
      },
      'phone',
    )
    return { seen, answer: (value: string[] | number[] | false) => s.input({ type: 'answer', id: now!.id, value }) }
  }
  return {
    browser,
    held,
    dir,
    id,
    view,
    ask: (multiple?: boolean) => opts[0]!.onFile!(multiple === undefined ? {} : { multiple }),
  }
}

test('맡긴 파일을 페이지에 주고, 페이지가 닫히면 지운다', async () => {
  const t = await rig()
  // 앱이 꺼지며 남은 것은 켤 때 지운다.
  expect(existsSync(join(t.dir, 'old'))).toBe(false)
  const v = t.view(true)
  const asked = t.ask(true)
  const ids = ['가', '나'].map((x) => t.held.hold('../사진.png', Buffer.from(x)).id)
  v.answer(ids)
  const paths = (await asked)!
  expect(paths.map((p) => [basename(p), readFileSync(p, 'utf8'), p.startsWith(t.dir)])).toEqual([
    ['사진.png', '가', true],
    ['사진.png', '나', true],
  ])
  t.browser.closePage(t.id)
  await expect.poll(() => paths.some((p) => existsSync(p))).toBe(false)
})

test('하나만 받는 칸에는 하나만 받고, 고르개의 답과 섞지 않는다', async () => {
  const t = await rig()
  const v = t.view(true)
  const asked = t.ask(false)
  const ids = [1, 2].map(() => t.held.hold('a', Buffer.from('a')).id)
  v.answer(ids)
  v.answer([0])
  v.answer([])
  v.answer([ids[0]!])
  expect(await asked).toHaveLength(1)
  const next = t.ask(false)
  v.answer(false)
  expect(await next).toBeUndefined()
})

test('올릴 수 없는 화면이나 파일 칸이 아닌 것에는 묻지 않고 알린다', async () => {
  const t = await rig()
  const old = t.view(false)
  expect(await t.ask(false)).toBeUndefined()
  expect(old.seen).toEqual([{ type: 'notice', code: 'file' }])
  const v = t.view(true)
  expect(await t.ask()).toBeUndefined()
  expect(v.seen).toEqual([
    { type: 'prompt', prompt: null },
    { type: 'notice', code: 'file' },
  ])
  // 함께 보는 옛 화면은 묻는 말을 모르므로 안내만 받는다.
  old.seen.length = 0
  const asked = t.ask(true)
  expect(old.seen).toEqual([{ type: 'notice', code: 'file' }])
  v.answer(false)
  await asked
})
