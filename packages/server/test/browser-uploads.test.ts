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
  writeFileSync(join(dir, 'old'), 'left from before')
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

test('gives held files to the page and deletes them when the page closes', async () => {
  const t = await rig()
  // What was left when the app quit is deleted at startup.
  expect(existsSync(join(t.dir, 'old'))).toBe(false)
  const v = t.view(true)
  const asked = t.ask(true)
  const ids = ['a', 'b'].map((x) => t.held.hold('../photo.png', Buffer.from(x)).id)
  v.answer(ids)
  const paths = (await asked)!
  expect(paths.map((p) => [basename(p), readFileSync(p, 'utf8'), p.startsWith(t.dir)])).toEqual([
    ['photo.png', 'a', true],
    ['photo.png', 'b', true],
  ])
  t.browser.closePage(t.id)
  await expect.poll(() => paths.some((p) => existsSync(p))).toBe(false)
})

test("a field for one file accepts only one, and answers are not mixed with the picker's", async () => {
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

test('tells instead of asking on a screen that cannot upload, or for something that is not a file field', async () => {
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
  // An old screen watching along does not know the question, so it gets only the notice.
  old.seen.length = 0
  const asked = t.ask(true)
  expect(old.seen).toEqual([{ type: 'notice', code: 'file' }])
  v.answer(false)
  await asked
})
