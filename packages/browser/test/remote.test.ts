import { setTimeout as sleep } from 'node:timers/promises'
import type { BrowserPick } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { PageDriver, type AttachOptions } from '../src/index.js'
import { page, type Sent } from './fake-page.js'

const live = () => new AbortController().signal
const inputs = (sent: Sent[]) => sent.filter((s) => s.method.startsWith('Input.')).map((s) => [s.method, s.params])
async function rig(opts: AttachOptions = {}) {
  const p = page()
  const d = await PageDriver.attach(p.cdp, opts)
  await d.run({ do: 'snapshot' }, live())
  await d.control('remote')
  p.sent.length = 0
  return { ...p, d }
}
/** 고르개 감시가 부르는 이름. */
const binding = (sent: Sent[]) => sent.find((s) => s.method === 'Runtime.addBinding')!.params.name as string

test('원격이 조작할 때는 보호를 켠 채 경고 창만 묻는다', async () => {
  const p = page()
  const asked: string[] = []
  const d = await PageDriver.attach(p.cdp, { onDialog: async (x) => (asked.push(x.message), true) })
  await d.run({ do: 'snapshot' }, live())
  const last = (m: string) => p.sent.filter((s) => s.method === m && !s.params.worldName).at(-1)!.params
  const guard = last('Page.addScriptToEvaluateOnNewDocument').source
  await d.control('remote')
  expect(last('Page.setInterceptFileChooserDialog')).toEqual({ enabled: true })
  expect(last('Page.addScriptToEvaluateOnNewDocument').source).toBe(guard)
  p.emit('Page.javascriptDialogOpening', { type: 'confirm', message: '지울까요?' })
  await sleep(10)
  expect(asked).toEqual(['지울까요?'])
  expect(last('Page.handleJavaScriptDialog')).toEqual({ accept: true })
})

test('답 없이 끝난 물음은 경고 창을 닫지 않고 다음에 조작하는 쪽이 답하게 한다', async () => {
  const p = page()
  const answers: (boolean | undefined)[] = [undefined, true]
  const d = await PageDriver.attach(p.cdp, { onDialog: async () => answers.shift() })
  await d.run({ do: 'snapshot' }, live())
  await d.control('remote')
  p.emit('Page.javascriptDialogOpening', { type: 'alert', message: '가' })
  await sleep(10)
  const told = () => p.sent.filter((s) => s.method === 'Page.handleJavaScriptDialog')
  expect(told()).toEqual([])
  expect(d.waitingDialog).toBeDefined()
  await d.control('user')
  await sleep(10)
  expect(told()).toHaveLength(1)
})

test('원격이 조작하지 않을 때는 입력을 보내지 않는다', async () => {
  const { d, sent } = await rig()
  for (const who of ['user', 'agent'] as const) {
    await d.control(who)
    d.input({ type: 'touch', phase: 'begin', x: 1, y: 2 })
    d.input({ type: 'text', text: '가' })
    d.input({ type: 'key', key: 'enter' })
  }
  expect(inputs(sent)).toEqual([])
})

test('터치, 휠, 글자, 키를 순서대로 CDP 명령으로 바꾼다', async () => {
  const { d, sent } = await rig()
  d.input({ type: 'touch', phase: 'move', x: 9, y: 9 })
  d.input({ type: 'touch', phase: 'end', x: 9, y: 9 })
  d.input({ type: 'touch', phase: 'begin', x: 10, y: 20 })
  d.input({ type: 'touch', phase: 'move', x: 10, y: 30 })
  d.input({ type: 'touch', phase: 'end', x: 10, y: 30 })
  d.input({ type: 'wheel', x: 5, y: 6, dx: 0, dy: 120 })
  d.input({ type: 'text', text: '한글' })
  d.input({ type: 'key', key: 'enter' })
  const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }
  expect(inputs(sent)).toEqual([
    ['Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 10, y: 20 }] }],
    ['Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 10, y: 30 }] }],
    ['Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }],
    ['Input.dispatchMouseEvent', { type: 'mouseWheel', x: 5, y: 6, deltaX: 0, deltaY: 120 }],
    ['Input.insertText', { text: '한글' }],
    ['Input.dispatchKeyEvent', expect.objectContaining({ type: 'keyDown', text: '\r', ...key })],
    ['Input.dispatchKeyEvent', expect.objectContaining({ type: 'keyUp', ...key })],
  ])
})

test('누른 채 넘어가거나 취소하면 눌린 채로 남지 않는다', async () => {
  const { d, sent } = await rig()
  const cancel = ['Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }]
  d.input({ type: 'touch', phase: 'begin', x: 1, y: 1 })
  await d.control('user')
  expect(inputs(sent).slice(1)).toEqual([cancel])
  await d.control('remote')
  d.input({ type: 'touch', phase: 'begin', x: 1, y: 1 })
  d.input({ type: 'touch', phase: 'cancel', x: 0, y: 0 })
  d.input({ type: 'touch', phase: 'end', x: 1, y: 1 })
  expect(inputs(sent).slice(3)).toEqual([cancel])
})

test('고르개를 누르면 묻고, 답을 그 문서에만 넣는다', async () => {
  const p = page()
  const asked: BrowserPick[] = []
  let answer: number[] | undefined = [1]
  const d = await PageDriver.attach(p.cdp, { onPick: async (x) => (asked.push(x), answer) })
  await d.control('remote')
  const pick = { kind: 'select', multiple: false, options: [{ label: '가', selected: true }, { label: '나' }] }
  const call = (payload: string, name = binding(p.sent)) =>
    p.emit('Runtime.bindingCalled', { name, payload, executionContextId: 42 })
  const told = () => p.sent.filter((s) => s.method === 'Runtime.evaluate' && s.params.contextId === 42)
  call(JSON.stringify(pick))
  await sleep(10)
  expect(asked).toEqual([pick])
  expect(told()).toHaveLength(1)
  expect(told()[0]!.params.expression).toContain('[1]')
  // 취소하면 그대로 둔다.
  answer = undefined
  call(JSON.stringify(pick))
  await sleep(10)
  expect(told()).toHaveLength(1)
  // 페이지가 같은 이름을 알 수 없고, 모르는 이름과 깨진 글은 버린다.
  call(JSON.stringify(pick), 'other')
  call('{')
  await d.control('agent')
  call(JSON.stringify(pick))
  await sleep(10)
  expect(asked).toHaveLength(2)
})

test('페이지가 파일을 달라고 하면 묻고, 고른 파일을 누른 칸에만 넣는다', async () => {
  const asked: object[] = []
  let answer: string[] | undefined = ['/tmp/a.png']
  const { d, emit, sent } = await rig({ onFile: async (f) => (asked.push(f), answer) })
  const put = () => sent.filter((s) => s.method === 'DOM.setFileInputFiles').map((s) => s.params)
  emit('Page.fileChooserOpened', { mode: 'selectMultiple', backendNodeId: 7 })
  await sleep(10)
  expect(put()).toEqual([{ files: ['/tmp/a.png'], backendNodeId: 7 }])
  // 파일 칸이 아니면 넣을 곳이 없다.
  emit('Page.fileChooserOpened', { mode: 'selectSingle' })
  answer = undefined
  emit('Page.fileChooserOpened', { mode: 'selectSingle', backendNodeId: 8 })
  await sleep(10)
  expect(asked).toEqual([{ multiple: true }, {}, { multiple: false }])
  // 고르는 사이 다른 쪽이 가져가면 넣지 않는다.
  answer = ['/tmp/b.png']
  emit('Page.fileChooserOpened', { mode: 'selectSingle', backendNodeId: 9 })
  await d.control('agent')
  emit('Page.fileChooserOpened', { mode: 'selectSingle', backendNodeId: 9 })
  await sleep(10)
  expect(asked).toHaveLength(4)
})
