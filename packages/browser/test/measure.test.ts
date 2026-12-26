import { expect, test } from 'vitest'
import { PageDriver } from '../src/index.js'
import { page } from './fake-page.js'

const SIZE = { width: 390, height: 844 }
const live = () => new AbortController().signal
const NODE = { selector: '#a', shape: 'p', text: '글', rect: { x: 0, y: 0, w: 1, h: 1 }, kind: 'text' }
/** 페이지 안 코드의 답을 흉내 낸다. steps는 Tab을 누를 때마다의 답이다. */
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
            { ...NODE, ignore: ['contrast', '모름'] },
            { ...NODE, ignore: ['모름'] },
          ],
          skipped: { frames: 0, canvas: 0, nodes: 0 },
        })
      if (e.includes('tab.start')) return value('next')
      if (e.includes('tab.step')) {
        const s = steps.shift()
        return value(typeof s === 'function' ? await s() : s)
      }
      if (e.includes('tab.finish'))
        return value({ focus: [{ selector: '#a', shape: 'p', text: '글', changed: false }], lost: false })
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

test('Tab은 처음으로 돌아올 때까지 누르고, 모르는 표시는 뺀다', async () => {
  const p = rig(['next', 'next', 'done'])
  const d = await PageDriver.attach(p.cdp)
  const m = await d.measure(SIZE, true, live())
  expect(p.tabs()).toBe(3)
  expect(m).toMatchObject({ size: SIZE, focus: [{ changed: false }], skipped: { focus: false } })
  expect(m.nodes.map((n) => n.ignore)).toEqual([['contrast'], undefined])
  expect(p.media()).toEqual([REDUCE, []])
  // focus를 보지 않으면 키를 누르지 않는다.
  await d.measure(SIZE, false, live())
  expect(p.tabs()).toBe(3)
})

test('40번을 누르면 다 보지 못했다고 적고 멈춘다', async () => {
  const p = rig(Array.from({ length: 60 }, () => 'next'))
  const m = await (await PageDriver.attach(p.cdp)).measure(SIZE, true, live())
  expect(p.tabs()).toBe(40)
  expect(m.skipped.focus).toBe(true)
})

test('중간에 멈춰도 포커스와 움직임 설정을 되돌린다', async () => {
  const stop = new AbortController()
  const p = rig(['next', () => (stop.abort(), new Promise(() => {}))])
  const d = await PageDriver.attach(p.cdp)
  await expect(d.measure(SIZE, true, stop.signal)).rejects.toMatchObject({ code: 'run_ended' })
  expect(p.media()).toEqual([REDUCE, []])
  expect(p.sent.some((s) => String(s.params.expression).includes('tab.finish'))).toBe(true)
  // 뒤의 동작이 막히지 않는다.
  expect((await d.measure(SIZE, false, live())).nodes).toHaveLength(2)
})

test('재는 사이 경고 창이 뜨면 알리고, 떠 있으면 시작하지 않는다', async () => {
  const p = rig([
    () =>
      new Promise(() => setTimeout(() => p.emit('Page.javascriptDialogOpening', { type: 'alert', message: '잠깐' }))),
  ])
  const d = await PageDriver.attach(p.cdp)
  await expect(d.measure(SIZE, true, live())).rejects.toMatchObject({ code: 'dialog_open' })
  const before = p.sent.length
  await expect(d.measure(SIZE, true, live())).rejects.toMatchObject({ code: 'dialog_open' })
  expect(p.sent.length).toBe(before)
})
