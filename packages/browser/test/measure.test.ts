import { expect, test } from 'vitest'
import { PageDriver } from '../src/index.js'
import { page } from './fake-page.js'

const SIZE = { width: 390, height: 844 }
const live = () => new AbortController().signal
const NODE = { selector: '#a', shape: 'p', text: 'text', rect: { x: 0, y: 0, w: 1, h: 1 }, kind: 'text' }
/** Imitates the replies of the code in the page. steps are the replies for each press of Tab. */
function rig(steps: (string | (() => unknown))[], more: Record<string, (p: never) => unknown> = {}) {
  const value = (v: unknown) => ({ result: { value: v } })
  const p = page({
    'Runtime.evaluate': async ({ expression: e }: { expression: string }) => {
      if (e.includes('innerWidth, height')) return value(SIZE)
      if (e.includes('.measure('))
        return value({
          url: 'https://a.example/',
          document: { width: 390, client: 390, wide: [] },
          nodes: [
            { ...NODE, ignore: ['contrast', 'unknown'] },
            { ...NODE, ignore: ['unknown'] },
          ],
          skipped: { frames: 0, canvas: 0, nodes: 0 },
        })
      if (e.includes('tab.start')) return value('next')
      if (e.includes('tab.step')) {
        const s = steps.shift()
        return value(typeof s === 'function' ? await s() : s)
      }
      if (e.includes('tab.finish'))
        return value({ focus: [{ selector: '#a', shape: 'p', text: 'text', changed: false }], lost: false })
      return value(false)
    },
    ...more,
  })
  const media = () => p.sent.filter((s) => s.method === 'Emulation.setEmulatedMedia').map((s) => s.params.features)
  const tabs = () =>
    p.sent.filter((s) => s.method === 'Input.dispatchKeyEvent' && s.params.type === 'rawKeyDown').length
  return { ...p, media, tabs }
}
const REDUCE = [{ name: 'prefers-reduced-motion', value: 'reduce' }]

test('presses Tab until it returns to the start, and leaves out unknown marks', async () => {
  const p = rig(['next', 'next', 'done'])
  const d = await PageDriver.attach(p.cdp)
  const m = await d.measure(SIZE, true, live())
  expect(p.tabs()).toBe(3)
  expect(m).toMatchObject({ size: SIZE, focus: [{ changed: false }], skipped: { focus: false } })
  expect(m.nodes.map((n) => n.ignore)).toEqual([['contrast'], undefined])
  expect(p.media()).toEqual([REDUCE, []])
  // Without focus, it does not press keys.
  await d.measure(SIZE, false, live())
  expect(p.tabs()).toBe(3)
})

test('after 40 presses, notes that it did not see everything and stops', async () => {
  const p = rig(Array.from({ length: 60 }, () => 'next'))
  const m = await (await PageDriver.attach(p.cdp)).measure(SIZE, true, live())
  expect(p.tabs()).toBe(40)
  expect(m.skipped.focus).toBe(true)
})

test('restores the focus and motion settings even when stopped midway', async () => {
  const stop = new AbortController()
  const p = rig(['next', () => (stop.abort(), new Promise(() => {}))])
  const d = await PageDriver.attach(p.cdp)
  await expect(d.measure(SIZE, true, stop.signal)).rejects.toMatchObject({ code: 'run_ended' })
  expect(p.media()).toEqual([REDUCE, []])
  expect(p.sent.some((s) => String(s.params.expression).includes('tab.finish'))).toBe(true)
  // Later actions are not blocked.
  expect((await d.measure(SIZE, false, live())).nodes).toHaveLength(2)
})

test('reports a dialog that opens while measuring, and does not start if one is open', async () => {
  const p = rig([
    () =>
      new Promise(() => setTimeout(() => p.emit('Page.javascriptDialogOpening', { type: 'alert', message: 'wait' }))),
  ])
  const d = await PageDriver.attach(p.cdp)
  await expect(d.measure(SIZE, true, live())).rejects.toMatchObject({ code: 'dialog_open' })
  const before = p.sent.length
  await expect(d.measure(SIZE, true, live())).rejects.toMatchObject({ code: 'dialog_open' })
  expect(p.sent.length).toBe(before)
})
