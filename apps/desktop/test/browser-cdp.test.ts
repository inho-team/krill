import { EventEmitter } from 'node:events'
import { expect, test } from 'vitest'
import { cdpOf, loadedOf, type PageView } from '../src/browser-cdp.js'

function rig() {
  const answer = new Map<string, (v: unknown) => void>()
  const dbg = Object.assign(new EventEmitter(), {
    sendCommand: (method: string) => new Promise((ok) => answer.set(method, ok)),
  }) as unknown as PageView['webContents']['debugger'] & EventEmitter
  const view: { webContents: PageView['webContents'] } = { webContents: { isDestroyed: () => false, debugger: dbg } }
  const cdp = cdpOf(view)
  const target = (what: 'attachedToTarget' | 'detachedFromTarget', sessionId: string, parent = '') =>
    dbg.emit('message', {}, `Target.${what}`, { sessionId }, parent)
  return { cdp, dbg, view, answer, target }
}

test('when an iframe goes away, only commands sent to it and its inner iframes fail', async () => {
  const t = rig()
  t.target('attachedToTarget', 'a')
  t.target('attachedToTarget', 'a1', 'a')
  t.target('attachedToTarget', 'b')
  const [a, a1, b, top] = [
    t.cdp.send('A', {}, 'a'),
    t.cdp.send('A1', {}, 'a1'),
    t.cdp.send('B', {}, 'b'),
    t.cdp.send('T'),
  ]
  t.target('detachedFromTarget', 'a')
  await expect(a).rejects.toThrow('is gone')
  await expect(a1).rejects.toThrow('is gone')
  t.answer.get('B')!(1)
  t.answer.get('T')!(2)
  expect(await Promise.all([b, top])).toEqual([1, 2])
})

test('only one listener is on the debugger however many times it attaches', () => {
  const t = rig()
  const before = t.dbg.listenerCount('message')
  for (let i = 0; i < 20; i++) cdpOf(t.view)
  expect(t.dbg.listenerCount('message')).toBe(before)
})

test('does not call the debugger once the page is gone from the view, even if it claims to be alive', async () => {
  const t = rig()
  Object.assign(t.view, { webContents: undefined })
  await expect(t.cdp.send('Overlay.disable')).rejects.toThrow('was closed')
  expect(t.answer.size).toBe(0)
})

test('does not fail waiting commands while the news that an iframe is gone is being delivered', async () => {
  const t = rig()
  t.target('attachedToTarget', 'a')
  let failed = false
  const sent = t.cdp.send('A', {}, 'a').catch(() => void (failed = true))
  t.target('detachedFromTarget', 'a')
  // Code that follows must not run in a microtask of the same place.
  await Promise.resolve().then(() => {})
  await new Promise<void>((r) => process.nextTick(r))
  expect(failed).toBe(false)
  await sent
  expect(failed).toBe(true)
})

test('waits until loading ends, or only up to the set time if it does not', async () => {
  let loading = false
  const wc = Object.assign(new EventEmitter(), { isLoading: () => loading }) as unknown as Parameters<
    typeof loadedOf
  >[0] &
    EventEmitter
  expect(loadedOf(wc)).toBeUndefined()
  loading = true
  const stopped = loadedOf(wc, 60_000)
  wc.emit('did-stop-loading')
  await stopped
  await loadedOf(wc, 10)
  expect(wc.listenerCount('did-stop-loading')).toBe(0)
})
