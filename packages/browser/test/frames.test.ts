import { expect, test } from 'vitest'
import { Frames } from '../src/frames.js'
import { page } from './fake-page.js'

const follows = (sent: { method: string }[]) => sent.filter((s) => s.method === 'Target.setAutoAttach').length
const tick = () => new Promise((r) => setTimeout(r, 0))

// iframe이 열리는 도중에 자동 연결을 켜면 그 iframe이 멈춰 페이지의 로딩이 끝나지 않는다.
test('로딩 중인 페이지에는 바로 붙되, iframe에는 로딩이 끝난 뒤에 붙는다', async () => {
  const { cdp, sent } = page()
  let end = () => {}
  const loading = new Promise<void>((r) => (end = r))
  const frames = new Frames({ ...cdp, loaded: () => loading }, async () => {})
  await frames.start()
  await tick()
  expect(follows(sent)).toBe(0)
  end()
  await tick()
  expect(follows(sent)).toBe(1)
})

test('로딩이 끝나기 전에 일을 마쳤으면 iframe에 붙지 않는다', async () => {
  const { cdp, sent } = page()
  let end = () => {}
  const loading = new Promise<void>((r) => (end = r))
  const frames = new Frames({ ...cdp, loaded: () => loading }, async () => {})
  await frames.start()
  frames.dispose()
  end()
  await tick()
  expect(follows(sent)).toBe(0)
})

test('이미 열려 있던 iframe인지를 준비하는 쪽에 알린다', async () => {
  const { cdp, emit } = page()
  const got: [string | undefined, boolean][] = []
  const frames = new Frames({ ...cdp, loaded: () => undefined }, async (s, open) => void got.push([s, open]))
  await frames.start()
  emit('Target.attachedToTarget', { sessionId: 'new', waitingForDebugger: true })
  emit('Target.attachedToTarget', { sessionId: 'old', waitingForDebugger: false })
  await tick()
  expect(got).toEqual([
    [undefined, false],
    ['new', false],
    ['old', true],
  ])
})
