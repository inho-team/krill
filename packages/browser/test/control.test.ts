import { setTimeout as sleep } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { ActionError, PageDriver, type Cdp } from '../src/index.js'

type Sent = { method: string; params: Record<string, unknown> }
/** 요소 하나(버튼)가 있는 페이지 흉내. answer로 특정 명령의 답을 바꾼다. */
function page(answer: Record<string, (p: never) => unknown> = {}) {
  const sent: Sent[] = []
  let listener: Parameters<Cdp['on']>[0] = () => {}
  const replies: Record<string, (p: never) => unknown> = {
    'Page.getFrameTree': () => ({ frameTree: { frame: { id: 'f', loaderId: 'l', url: 'https://a.example/' } } }),
    'Page.createIsolatedWorld': () => ({ executionContextId: 7 }),
    'Page.addScriptToEvaluateOnNewDocument': () => ({ identifier: `s${sent.length}` }),
    'Page.getLayoutMetrics': () => ({
      cssLayoutViewport: { pageX: 0, pageY: 0, clientWidth: 800, clientHeight: 600 },
      visualViewport: { clientWidth: 800 },
      cssVisualViewport: { clientWidth: 800 },
    }),
    'Accessibility.getFullAXTree': () => ({
      nodes: [
        { nodeId: '1', ignored: false, role: { value: 'RootWebArea' }, name: { value: 'a' }, childIds: ['2'] },
        {
          nodeId: '2',
          parentId: '1',
          ignored: false,
          role: { value: 'button' },
          name: { value: '저장' },
          backendDOMNodeId: 5,
          childIds: [],
        },
      ],
    }),
    'DOMSnapshot.captureSnapshot': () => ({
      strings: ['f', 'BUTTON'],
      documents: [
        {
          frameId: 0,
          nodes: { nodeName: [1], backendNodeId: [5], attributes: [[]] },
          layout: { nodeIndex: [0], bounds: [[10, 10, 50, 20]] },
        },
      ],
    }),
    'DOM.resolveNode': () => ({ object: { objectId: 'o' } }),
    'DOM.getBoxModel': () => ({ model: { border: [10, 10, 60, 10, 60, 30, 10, 30] } }),
    'Runtime.callFunctionOn': () => ({ result: { objectId: 'o', value: { x: 5, y: 5 } } }),
    'Runtime.evaluate': () => ({ result: { value: 1 } }),
    ...answer,
  }
  const cdp: Cdp = {
    send: async (method, params = {}) => {
      sent.push({ method, params: params as Record<string, unknown> })
      return (await replies[method]?.(params as never)) ?? {}
    },
    on: (l) => {
      listener = l
      return () => {}
    },
  }
  return { cdp, sent, emit: (method: string, p: object) => listener(method, p) }
}
const live = () => new AbortController().signal
const taken = new ActionError('user_in_control', '사용자가 가져갔다.')
const inputs = (sent: Sent[]) => sent.filter((s) => s.method.startsWith('Input.dispatch'))

test('멈춘 뒤에는 명령을 하나도 보내지 않고, 멈춘 이유를 그대로 알린다', async () => {
  const p = page()
  const d = await PageDriver.attach(p.cdp)
  const stop = new AbortController()
  const going = d.run({ do: 'waitForText', text: '없는 글' }, stop.signal)
  await sleep(250)
  stop.abort(taken)
  const before = p.sent.length
  await expect(going).rejects.toBe(taken)
  await sleep(400)
  expect(p.sent.length).toBe(before)
  await expect(d.run({ do: 'click', target: 'loc=css:#x' }, stop.signal)).rejects.toBe(taken)
  expect(p.sent.length).toBe(before)
})

test('누른 채 멈추면 화면 밖에서 놓아 클릭이 되지 않게 한다', async () => {
  const stop = new AbortController()
  const p = page({
    'Input.dispatchMouseEvent': (e: { type: string }) => {
      if (e.type === 'mousePressed') stop.abort(taken)
      return {}
    },
  })
  const d = await PageDriver.attach(p.cdp)
  await expect(d.run({ do: 'click', target: 'loc=role:button[name=저장]' }, stop.signal)).rejects.toBe(taken)
  await sleep(20)
  const all = inputs(p.sent).map((s) => s.params)
  expect(all.map((e) => e.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
  expect(all[1]).toMatchObject({ x: 15, y: 15 })
  expect(all[2]).toMatchObject({ x: -1, y: -1 })
})

test('돌려받으면 예전 번호는 쓸 수 없고 같은 번호를 다시 쓰지 않는다', async () => {
  const p = page()
  const d = await PageDriver.attach(p.cdp)
  const read = async () => String((await d.run({ do: 'snapshot' }, live())).receipt.value)
  expect(await read()).toContain('[ref=1]')
  await d.control(true)
  await d.control(false)
  await expect(d.run({ do: 'click', target: '@1' }, live())).rejects.toMatchObject({ code: 'stale_ref' })
  expect(await read()).toContain('[ref=2]')
})

test('사용자가 조작하는 동안 가로채기를 풀고, 돌려받으면 다시 건다', async () => {
  const p = page()
  const d = await PageDriver.attach(p.cdp)
  await d.run({ do: 'snapshot' }, live())
  const last = (m: string) => p.sent.filter((s) => s.method === m).at(-1)!.params
  expect(last('Page.setInterceptFileChooserDialog')).toEqual({ enabled: true })
  const guard = last('Page.addScriptToEvaluateOnNewDocument').source
  await d.control(true)
  expect(last('Page.setInterceptFileChooserDialog')).toEqual({ enabled: false })
  expect(p.sent.some((s) => s.method === 'Page.removeScriptToEvaluateOnNewDocument')).toBe(true)
  expect(last('Page.addScriptToEvaluateOnNewDocument').source).not.toBe(guard)
  await d.control(false)
  expect(last('Page.setInterceptFileChooserDialog')).toEqual({ enabled: true })
  expect(last('Page.addScriptToEvaluateOnNewDocument').source).toBe(guard)
})

test('사용자가 조작할 때 뜬 경고 창과, 가져올 때 떠 있던 경고 창은 사용자에게 묻는다', async () => {
  const p = page()
  const asked: string[] = []
  const d = await PageDriver.attach(p.cdp, {
    onDialog: async (x) => {
      asked.push(`${x.type} ${x.message}`)
      return x.type === 'confirm'
    },
  })
  await d.run({ do: 'snapshot' }, live())
  p.emit('Page.javascriptDialogOpening', { type: 'alert', message: '처음' })
  await sleep(10)
  expect(asked).toEqual([])
  await d.control(true)
  await sleep(10)
  p.emit('Page.javascriptDialogClosed', {})
  p.emit('Page.javascriptDialogOpening', { type: 'confirm', message: '둘째' })
  await sleep(10)
  expect(asked).toEqual(['alert 처음', 'confirm 둘째'])
  const answers = p.sent.filter((s) => s.method === 'Page.handleJavaScriptDialog').map((s) => s.params)
  expect(answers).toEqual([{ accept: false }, { accept: true }])
})

test('화면을 잠깐 찍지 못해도 연 페이지를 실패로 알리지 않는다', async () => {
  const open = async (fails: number, action: Parameters<PageDriver['run']>[0]) => {
    let shots = 0
    const p = page({
      'Page.navigate': () => ({ frameId: 'f' }),
      'Page.captureScreenshot': () => {
        if (++shots <= fails) throw new Error('Unable to capture screenshot')
        return { data: '그림' }
      },
      'Page.reload': () => {
        setTimeout(() => {
          p.emit('Page.frameNavigated', { frame: { id: 'f', loaderId: 'l2', url: 'https://a.example/' } })
          p.emit('Page.domContentEventFired', {})
          p.emit('Page.loadEventFired', {})
          p.emit('Page.frameStoppedLoading', { frameId: 'f' })
        }, 5)
        return {}
      },
    })
    const d = await PageDriver.attach(p.cdp)
    const r = await d.run(action, live())
    return { shots, value: r.receipt.value }
  }
  expect(await open(1, { do: 'reload' })).toMatchObject({ shots: 2 })
  // 끝내 찍지 못해도 페이지는 열렸다.
  await open(99, { do: 'reload' })
  expect(await open(1, { do: 'screenshot' })).toEqual({ shots: 2, value: '그림' })
  await expect(open(99, { do: 'screenshot' })).rejects.toThrow('Unable to capture screenshot')
})
