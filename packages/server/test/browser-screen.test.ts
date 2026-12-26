import type { AttachOptions, Cdp } from '@pitter/browser'
import { decodeDeviceFrame, type BrowserScreenMessage } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { BrowserAgents, type Driver } from '../src/browser/browser-agent.js'
import { LentTabs } from '../src/browser/browser-lent.js'
import { BrowserScreens } from '../src/browser/browser-screen.js'
import { BrowserService } from '../src/browser/browser.js'
import { fakeBrowser } from './fake-browser.js'

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))

async function rig() {
  const fake = fakeBrowser()
  const calls: string[] = []
  const settings = new Map<string, unknown>()
  const store = {
    getSetting: <T>(k: string, f: T) => (settings.get(k) as T) ?? f,
    setSetting: (k: string, v: unknown) => void settings.set(k, structuredClone(v)),
  }
  const listeners = new Map<string, Set<Parameters<Cdp['on']>[0]>>()
  fake.host.cdp = async (pageId) => ({
    send: async (method) => (/creen(cast|shot)/.test(method) && calls.push(method.replace('Page.', '')), {}),
    on: (l) => {
      const all = listeners.get(pageId) ?? new Set()
      listeners.set(pageId, all.add(l))
      return () => all.delete(l)
    },
  })
  let now = 1_000_000
  const opts: AttachOptions[] = []
  const driver: Driver = {
    run: async () => ({ receipt: {} }),
    control: async () => {},
    measure: () => Promise.reject(new Error('not measured')),
    pickOne: async () => undefined,
    stepOne: async () => undefined,
    mark: async () => {},
    pickAt: async () => undefined,
    stepAt: async () => undefined,
    input: (m) => void calls.push(`${m.type}${'phase' in m ? ` ${m.phase}` : ''}${'x' in m ? ` ${m.x},${m.y}` : ''}`),
    dispose: () => {},
  }
  const browser = new BrowserService({ store, host: fake.host, pitterPorts: () => [] })
  const agents = new BrowserAgents({
    browser,
    store,
    now: () => now,
    attach: async (_c, o) => (opts.push(o), driver),
  })
  const screens = new BrowserScreens(browser, agents, new LentTabs(browser))
  const { id } = agents.create({ name: 'Research' })
  const run = agents.start(id)
  await agents.act(run.id, { open: 'https://a.example/' })
  run.end()
  const page = `${id}-p1`
  const emit = (method: string, p: object) => [...(listeners.get(page) ?? [])].forEach((l) => l(method, p))
  const frame = (text: string, [deviceWidth, deviceHeight] = [1000, 500]) =>
    emit('Page.screencastFrame', {
      data: Buffer.from(text).toString('base64'),
      sessionId: 1,
      metadata: { deviceWidth, deviceHeight },
    })
  const view = (pageId = page, arrives = true) => {
    const got: string[] = []
    const asked: BrowserScreenMessage[] = []
    const v = { got, asked, buffered: 0, gone: 0 }
    const screen = screens.attach(pageId, {
      frame: (b) => {
        const { kind, data } = decodeDeviceFrame(b.slice().buffer)
        got.push(`${kind} ${Buffer.from(data).toString()}`)
      },
      message: (m) => void asked.push(m),
      bufferedAmount: () => v.buffered,
      gone: () => void v.gone++,
      arrives,
    })
    return Object.assign(v, screen)
  }
  const resizes = () => fake.calls.filter((c) => c.startsWith('resize')).map((c) => c.split(' ')[2])
  return {
    fake,
    calls,
    agents,
    browser,
    screens,
    id,
    page,
    opts,
    frame,
    emit,
    view,
    resizes,
    pass: (ms: number) => (now += ms),
  }
}

test('there is one stream however many screens watch, and a late screen gets the last picture at once', async () => {
  const t = await rig()
  expect(t.calls).toEqual([])
  const a = t.view()
  await tick()
  t.frame('1')
  const b = t.view()
  await tick()
  t.frame('2')
  expect(a.got).toEqual(['1 1', '1 2'])
  expect(b.got).toEqual(['1 1', '1 2'])
  expect(t.calls.filter((c) => c === 'startScreencast')).toHaveLength(1)
  expect(t.calls.filter((c) => c === 'screencastFrameAck')).toHaveLength(2)
  a.close()
  expect(t.calls).not.toContain('stopScreencast')
  b.close()
  expect(t.calls).toContain('stopScreencast')
  t.frame('3')
  expect(b.got).toHaveLength(2)
})

test('keeps only the newest picture for a slow screen', async () => {
  const t = await rig()
  const slow = t.view()
  const fast = t.view()
  await tick()
  slow.buffered = 10
  for (const n of ['1', '2', '3']) t.frame(n)
  await tick(50)
  expect(fast.got).toHaveLength(3)
  expect(slow.got).toEqual([])
  slow.buffered = 0
  await expect.poll(() => slow.got).toEqual(['1 3'])
})

test('continues when an idle page opens again, and tells when it closes', async () => {
  const t = await rig()
  const v = t.view()
  await tick()
  t.pass(31 * 60_000)
  t.agents.sweep()
  await t.agents.take(t.id)
  await tick()
  expect(t.calls.filter((c) => c === 'startScreencast')).toHaveLength(2)
  t.frame('again')
  expect(v.got).toEqual(['1 again'])
  expect(v.gone).toBe(0)
  await t.agents.finish(t.id)
  expect(v.gone).toBe(1)
  expect(() => t.view()).toThrow(expect.objectContaining({ code: 'page_closed' }))
})

test('redraws when the first picture of a still page, or one with a new size, does not arrive', async () => {
  const t = await rig()
  const shots = () => t.calls.filter((c) => c === 'captureScreenshot').length
  const v = t.view()
  await expect.poll(shots).toBeGreaterThan(0)
  t.frame('1', [1280, 800])
  await tick(250)
  const first = shots()
  await tick(250)
  expect(shots()).toBe(first)
  await t.agents.take(t.id, true)
  v.input({ type: 'size', width: 390, height: 700 })
  await expect.poll(shots).toBeGreaterThan(first)
  t.frame('2', [390, 700])
  await tick(250)
  const second = shots()
  // After giving back, a picture of the original size must arrive.
  await t.agents.giveBack(t.id)
  await expect.poll(shots).toBeGreaterThan(second)
  // Even if it never arrives, it does not keep capturing.
  await tick(1300)
  const last = shots()
  await tick(400)
  expect(shots()).toBe(last)
})

test('my tabs cannot be seen', async () => {
  const t = await rig()
  const { id } = t.browser.openMine('example.com')
  for (const p of [id, '', 'me', '-p1'])
    expect(() => t.view(p)).toThrow(expect.objectContaining({ code: 'page_closed' }))
})

test('accepts input and size only while controlled remotely, and turns positions into page coordinates', async () => {
  const t = await rig()
  const v = t.view()
  await tick()
  t.calls.length = 0
  const touch = (phase: 'begin' | 'end') => v.input({ type: 'touch', phase, x: 0.5, y: 0.1 })
  const all = () => {
    v.input({ type: 'size', width: 390, height: 700 })
    touch('begin')
    v.input({ type: 'text', text: 'secret' })
  }
  all()
  await t.agents.take(t.id)
  all()
  await tick()
  expect(t.calls).toEqual([])
  expect(t.resizes()).toEqual([])
  // Uses the size told earlier.
  await t.agents.take(t.id, true)
  expect(t.resizes()).toEqual(['390x700'])
  touch('begin')
  await tick()
  expect(t.calls).toEqual([])
  t.frame('1')
  t.calls.length = 0
  touch('begin')
  v.input({ type: 'wheel', x: 1, y: 1, dx: 0, dy: 5 })
  v.input({ type: 'key', key: 'enter' })
  await tick()
  expect(t.calls).toEqual(['touch begin 500,50', 'wheel 1000,500', 'key'])
  // Releases when the screen that was pressing disconnects.
  v.close()
  await tick()
  expect(t.calls.at(-1)).toBe('touch cancel 0,0')
})

test('when watched together, follows the size of the screen that acted last', async () => {
  const t = await rig()
  const a = t.view()
  const b = t.view()
  await t.agents.take(t.id, true)
  a.input({ type: 'size', width: 390, height: 700 })
  b.input({ type: 'size', width: 800, height: 600 })
  expect(t.resizes()).toEqual(['390x700'])
  b.input({ type: 'key', key: 'tab' })
  b.input({ type: 'key', key: 'tab' })
  a.input({ type: 'size', width: 390, height: 500 })
  expect(t.resizes()).toEqual(['390x700', '800x600'])
  a.input({ type: 'key', key: 'tab' })
  expect(t.resizes().at(-1)).toBe('390x500')
})

test('questions show one at a time, also on a screen that attaches again, and only one answer is heard', async () => {
  const t = await rig()
  await t.agents.take(t.id, true)
  const { onDialog, onPick } = t.opts[0]!
  const first = onDialog!({ type: 'confirm', message: 'Delete it?' })
  const second = onPick!({ kind: 'select', multiple: false, options: [{ label: 'a' }] })
  const v = t.view()
  const id = () => {
    const m = v.asked.at(-1)!
    return m.type === 'prompt' ? m.prompt?.id : undefined
  }
  expect(v.asked).toMatchObject([{ prompt: { kind: 'dialog', dialog: 'confirm', message: 'Delete it?' } }])
  const one = id()!
  v.input({ type: 'answer', id: one, value: [0] })
  expect(id()).toBe(one)
  v.input({ type: 'answer', id: one, value: true })
  v.input({ type: 'answer', id: one, value: false })
  expect(await first).toBe(true)
  expect(v.asked.at(-1)).toMatchObject({ prompt: { kind: 'select' } })
  v.input({ type: 'answer', id: id()!, value: [0] })
  expect(await second).toEqual([0])
  expect(v.asked.at(-1)).toEqual({ type: 'prompt', prompt: null })
})

test('withdraws the question when the Mac takes over or the page side ends it', async () => {
  const t = await rig()
  await t.agents.take(t.id, true)
  const v = t.view()
  await tick()
  const { onDialog, onPick, onFile } = t.opts[0]!
  const closed = onDialog!({ type: 'alert', message: 'a' })
  t.emit('Page.javascriptDialogClosed', {})
  expect(await closed).toBeUndefined()
  const moved = onPick!({ kind: 'input', input: 'date', value: '' })
  t.emit('Page.frameNavigated', { frame: { id: 'f' } })
  expect(await moved).toBeUndefined()
  const taken = onDialog!({ type: 'alert', message: 'b' })
  await t.agents.take(t.id)
  expect(await taken).toBeUndefined()
  expect(v.asked.at(-1)).toEqual({ type: 'prompt', prompt: null })
  // An alert dialog while the Mac is in control shows on the Mac.
  expect(await onDialog!({ type: 'alert', message: 'c' })).toBe(true)
  expect(await onFile!({ multiple: false })).toBeUndefined()
  expect(v.asked.at(-1)).toEqual({ type: 'notice', code: 'file' })
})

test('closing clears the redraw timer so that a closed space is not read after the app quits', async () => {
  const t = await rig()
  const v = t.view()
  // The app quits while a redraw timer is set because the first picture has not arrived.
  await expect.poll(() => t.calls.filter((c) => c === 'captureScreenshot').length).toBeGreaterThan(0)
  let reads = 0
  const snapshot = t.browser.snapshot.bind(t.browser)
  t.browser.snapshot = () => (reads++, snapshot())
  t.screens.close()
  await t.agents.close()
  await t.browser.close()
  await tick(400)
  expect(reads).toBe(0)
  expect(v.gone).toBe(1)
  expect(() => t.view()).toThrow(expect.objectContaining({ code: 'page_closed' }))
})

test('tells watching screens the spot about to be pressed as a ratio, and presses once it has reached them all', async () => {
  const t = await rig()
  const aim = t.opts[0]!.onAim!
  // With no screen watching it does not wait.
  expect(aim({ x: 1, y: 1, press: true })).toBeUndefined()
  const a = t.view()
  const b = t.view()
  await tick()
  expect(aim({ x: 1, y: 1, press: true })).toBeUndefined()
  t.frame('1')
  let done = false
  void aim({ x: 250, y: 600, press: true })!.then(() => (done = true))
  expect(a.asked).toEqual([{ type: 'cursor', n: 1, x: 0.25, y: 1, press: true }])
  a.input({ type: 'arrived', n: 1 })
  a.input({ type: 'arrived', n: 1 })
  await tick()
  expect(done).toBe(false)
  // It does not wait for a disconnected screen.
  b.close()
  await tick()
  expect(done).toBe(true)
  a.close()
})

test('a screen that does not answer (a phone) only gets the spot and does not make the agent wait', async () => {
  const t = await rig()
  const aim = t.opts[0]!.onAim!
  const phone = t.view(undefined, false)
  await tick()
  t.frame('1')
  expect(aim({ x: 500, y: 250, press: false })).toBeUndefined()
  expect(phone.asked).toEqual([{ type: 'cursor', n: 1, x: 0.5, y: 0.5 }])
  // When a screen that answers watches too, only that screen is waited for.
  const web = t.view()
  let done = false
  void aim({ x: 500, y: 250, press: false })!.then(() => (done = true))
  await tick()
  expect(done).toBe(false)
  web.input({ type: 'arrived', n: 2 })
  await tick()
  expect(done).toBe(true)
  phone.close()
  web.close()
})
