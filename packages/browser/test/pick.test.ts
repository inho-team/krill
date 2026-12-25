import { setTimeout as sleep } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { PageDriver, pickOnce, type Press } from '../src/index.js'
import { page, type Sent } from './fake-page.js'

const INFO = {
  url: 'https://a.example/',
  selector: '#b',
  html: '<button id="b">저장</button>',
  styles: {},
  secret: false,
}
const answers = {
  'Runtime.callFunctionOn': () => ({ result: { value: INFO } }),
  'DOM.getBoxModel': () => ({ model: { border: [10, 10, 60, 10, 60, 30, 10, 30], content: [100, 200] } }),
}
const modes = (sent: Sent[]) => sent.filter((s) => s.method === 'Overlay.setInspectMode').map((s) => s.params.mode)

test('고른 요소를 격리된 환경에서 읽고 검사를 끈다', async () => {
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
  // 내 탭에서는 페이지의 경고 창을 가로채지 않고, 페이지의 실행 환경에 아무것도 넣지 않는다.
  const used = new Set(p.sent.map((s) => s.method))
  for (const m of ['Page.enable', 'Runtime.enable', 'Page.addScriptToEvaluateOnNewDocument', 'Runtime.evaluate'])
    expect(used).not.toContain(m)
})

test('상자의 비율은 스크롤 막대까지 더한 화면으로 센다', async () => {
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
  // 축소해 보이는 폰 크기의 페이지에서는 막대가 아니다.
  expect(await boxOf([1200, 600])).toBe(50 / 800)
})

test('누른 자리를 알리면 검사를 켠 뒤에만 움직임과 누름을 보내고, 뗌은 보내지 않는다', async () => {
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
  // 끝난 뒤의 누름은 보내지 않는다. 검사가 꺼져 페이지가 받게 된다.
  press({ x: 3, y: 4 })
  await sleep(20)
  expect(p.sent.filter((s) => s.method === 'Input.dispatchMouseEvent')).toHaveLength(2)
})

test('Esc를 누르면 아무것도 주지 않고, 멈추면 검사를 끈다', async () => {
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

test('페이지가 멈춰 답하지 않아도 취소하면 곧 끝난다', async () => {
  const never = () => new Promise(() => {})
  for (const stuck of ['Page.getFrameTree', 'Overlay.enable', 'Overlay.setInspectMode', 'Overlay.disable']) {
    const p = page({ ...answers, [stuck]: never })
    const stop = new AbortController()
    const picking = pickOnce(p.cdp, stop.signal)
    await sleep(20)
    stop.abort()
    expect(await Promise.race([picking, sleep(1500, '멈춤')]), stuck).toBeUndefined()
  }
  // 고른 뒤 요소를 읽다가 멈춰도 같다.
  const p = page({ ...answers, 'Runtime.callFunctionOn': never })
  const stop = new AbortController()
  const picking = pickOnce(p.cdp, stop.signal)
  await sleep(20)
  p.emit('Overlay.inspectNodeRequested', { backendNodeId: 5 })
  await sleep(20)
  stop.abort()
  expect(await Promise.race([picking, sleep(1500, '멈춤')])).toBeUndefined()
}, 15_000)

test('고르는 중에 생긴 다른 출처 iframe에서도 고르고, 자리는 페이지 좌표로 준다', async () => {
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

test('조작하는 쪽이 바뀌면 공간의 고르기가 끝난다', async () => {
  const p = page(answers)
  const d = await PageDriver.attach(p.cdp, { who: 'user' })
  const picking = d.pickOne(new AbortController().signal)
  await sleep(20)
  await d.control('agent')
  expect(await picking).toBeUndefined()
  expect(modes(p.sent).at(-1)).toBe('none')
})

test('공간에서 다시 고르면 앞의 고르기를 다 끈 다음에 켠다', async () => {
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

test('Shift를 누른 채 고르면 더 고르겠다고 알린다', async () => {
  const p = page(answers)
  let press: (at: { x: number; y: number; shift?: boolean }) => void = () => {}
  const picking = pickOnce(p.cdp, new AbortController().signal, { onPress: (l) => (press = l) })
  await sleep(20)
  press({ x: 3, y: 4, shift: true })
  p.emit('Overlay.inspectNodeRequested', { backendNodeId: 5 })
  expect(await picking).toMatchObject({ selector: '#b', more: true })
})

test('키로 고르면 어느 키인지 함께 준다', async () => {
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
