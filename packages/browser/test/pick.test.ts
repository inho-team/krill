import { setTimeout as sleep } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { PageDriver, pickOnce, type Press } from '../src/index.js'
import { page, type Sent } from './fake-page.js'

const INFO = {
  url: 'https://a.example/',
  selector: '#b',
  html: '<button id="b">Save</button>',
  styles: {},
  secret: false,
}
const answers = {
  'Runtime.callFunctionOn': () => ({ result: { value: INFO } }),
  'DOM.getBoxModel': () => ({ model: { border: [10, 10, 60, 10, 60, 30, 10, 30], content: [100, 200] } }),
}
const modes = (sent: Sent[]) => sent.filter((s) => s.method === 'Overlay.setInspectMode').map((s) => s.params.mode)

test('reads the picked element in an isolated world and turns off inspection', async () => {
  const p = page(answers)
  const picking = pickOnce(p.cdp, new AbortController().signal)
  await sleep(20)
  expect(modes(p.sent)).toEqual(['searchForNode'])
  p.emit('Overlay.inspectNodeRequested', { backendNodeId: 5 })
  expect(await picking).toEqual({
    ...INFO,
    ref: 'f:5',
    rect: { x: 10, y: 10, width: 50, height: 20 },
    box: { x: 10 / 800, y: 10 / 600, width: 50 / 800, height: 20 / 600 },
  })
  expect(p.sent.find((s) => s.method === 'DOM.resolveNode')!.params).toEqual({
    backendNodeId: 5,
    executionContextId: 7,
  })
  expect(modes(p.sent)).toEqual(['searchForNode', 'none'])
  expect(
    p.sent
      .filter((s) => s.method.startsWith('Overlay.'))
      .map((s) => s.method)
      .slice(-3),
  ).toEqual(['Overlay.setInspectMode', 'Overlay.hideHighlight', 'Overlay.disable'])
  // In the user's own tab, does not intercept the page's dialogs and puts nothing into the page's worlds.
  const used = new Set(p.sent.map((s) => s.method))
  for (const m of ['Page.enable', 'Runtime.enable', 'Page.addScriptToEvaluateOnNewDocument', 'Runtime.evaluate'])
    expect(used).not.toContain(m)
})

test('counts the ratio of the box against the screen including the scroll bars', async () => {
  const boxOf = async (inner: [number, number]) => {
    const p = page({
      ...answers,
      'Runtime.callFunctionOn': (q: { functionDeclaration: string }) => ({
        result: { value: q.functionDeclaration.includes('innerWidth') ? inner : INFO },
      }),
    })
    const picking = pickOnce(p.cdp, new AbortController().signal)
    await sleep(20)
    p.emit('Overlay.inspectNodeRequested', { backendNodeId: 5 })
    return (await picking)?.box?.width
  }
  expect(await boxOf([815, 600])).toBe(50 / 815)
  // On a zoomed-out phone-size page, it is not a bar.
  expect(await boxOf([1200, 600])).toBe(50 / 800)
})

test('when presses are reported, sends the move and press only after inspection is on, and does not send the release', async () => {
  const p = page(answers)
  let press: (at: { x: number; y: number }) => void = () => {}
  const picking = pickOnce(p.cdp, new AbortController().signal, { onPress: (l) => (press = l) })
  await sleep(20)
  press({ x: 3, y: 4 })
  await sleep(20)
  const mouse = p.sent.filter((s) => s.method === 'Input.dispatchMouseEvent').map((s) => s.params)
  expect(mouse).toEqual([
    { type: 'mouseMoved', x: 3, y: 4 },
    { type: 'mousePressed', x: 3, y: 4, button: 'left', clickCount: 1 },
  ])
  p.emit('Overlay.inspectNodeRequested', { backendNodeId: 5 })
  const got = await picking
  expect(got!.selector).toBe('#b')
  expect(got).not.toHaveProperty('more')
  // Does not send presses after it ended. Inspection is off, so the page would get them.
  press({ x: 3, y: 4 })
  await sleep(20)
  expect(p.sent.filter((s) => s.method === 'Input.dispatchMouseEvent')).toHaveLength(2)
})

test('returns nothing on Esc, and turns off inspection when stopped', async () => {
  const a = page(answers)
  const esc = pickOnce(a.cdp, new AbortController().signal)
  await sleep(20)
  a.emit('Overlay.inspectModeCanceled', {})
  expect(await esc).toBeUndefined()

  const b = page(answers)
  const stop = new AbortController()
  const picking = pickOnce(b.cdp, stop.signal)
  await sleep(20)
  stop.abort()
  expect(await picking).toBeUndefined()
  expect(modes(b.sent)).toEqual(['searchForNode', 'none'])
})

test('ends soon on cancel even if the page is frozen and does not answer', async () => {
  const never = () => new Promise(() => {})
  for (const stuck of ['Page.getFrameTree', 'Overlay.enable', 'Overlay.setInspectMode', 'Overlay.disable']) {
    const p = page({ ...answers, [stuck]: never })
    const stop = new AbortController()
    const picking = pickOnce(p.cdp, stop.signal)
    await sleep(20)
    stop.abort()
    expect(await Promise.race([picking, sleep(1500, 'stuck')]), stuck).toBeUndefined()
  }
  // The same goes for freezing while reading the element after the pick.
  const p = page({ ...answers, 'Runtime.callFunctionOn': never })
  const stop = new AbortController()
  const picking = pickOnce(p.cdp, stop.signal)
  await sleep(20)
  p.emit('Overlay.inspectNodeRequested', { backendNodeId: 5 })
  await sleep(20)
  stop.abort()
  expect(await Promise.race([picking, sleep(1500, 'stuck')])).toBeUndefined()
}, 15_000)

test('also picks in a cross-origin iframe that appears during picking, and gives the position in page coordinates', async () => {
  const p = page({
    ...answers,
    'DOM.getFrameOwner': () => ({ backendNodeId: 9 }),
  })
  const picking = pickOnce(p.cdp, new AbortController().signal)
  await sleep(20)
  p.emit('Target.attachedToTarget', { sessionId: 'S' })
  await sleep(20)
  expect(modes(p.sent)).toEqual(['searchForNode', 'searchForNode'])
  p.emit('Overlay.inspectNodeRequested', { backendNodeId: 5 }, 'S')
  expect((await picking)!.rect).toEqual({ x: 110, y: 210, width: 50, height: 20 })
})

test('picking in a space ends when control changes', async () => {
  const p = page(answers)
  const d = await PageDriver.attach(p.cdp, { who: 'user' })
  const picking = d.pickOne(new AbortController().signal)
  await sleep(20)
  await d.control('agent')
  expect(await picking).toBeUndefined()
  expect(modes(p.sent).at(-1)).toBe('none')
})

test('when picking again in a space, turns on only after the previous pick is fully off', async () => {
  const p = page(answers)
  const d = await PageDriver.attach(p.cdp, { who: 'user' })
  const first = d.pickOne(new AbortController().signal)
  await sleep(20)
  const second = d.pickOne(new AbortController().signal)
  expect(await first).toBeUndefined()
  await sleep(20)
  expect(modes(p.sent)).toEqual(['searchForNode', 'none', 'searchForNode'])
  p.emit('Overlay.inspectNodeRequested', { backendNodeId: 5 })
  expect((await second)!.selector).toBe('#b')
})

test('picking with Shift held tells that more will be picked', async () => {
  const p = page(answers)
  let press: (at: { x: number; y: number; shift?: boolean }) => void = () => {}
  const picking = pickOnce(p.cdp, new AbortController().signal, { onPress: (l) => (press = l) })
  await sleep(20)
  press({ x: 3, y: 4, shift: true })
  p.emit('Overlay.inspectNodeRequested', { backendNodeId: 5 })
  expect(await picking).toMatchObject({ selector: '#b', more: true })
})

test('when picked with a key, also tells which key', async () => {
  const p = page(answers)
  let press: (at: Press) => void = () => {}
  const picking = pickOnce(p.cdp, new AbortController().signal, { onPress: (l) => (press = l) })
  await sleep(20)
  press({ x: 3, y: 4, key: 's' })
  await sleep(20)
  expect(p.sent.filter((s) => s.method === 'Input.dispatchMouseEvent')).toHaveLength(2)
  p.emit('Overlay.inspectNodeRequested', { backendNodeId: 5 })
  expect(await picking).toMatchObject({ selector: '#b', key: 's' })
})
