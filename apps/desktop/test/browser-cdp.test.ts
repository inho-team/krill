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

test('iframe이 사라지면 그 iframe과 안쪽 iframe에 보낸 명령만 실패한다', async () => {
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
  await expect(a).rejects.toThrow('사라졌다')
  await expect(a1).rejects.toThrow('사라졌다')
  t.answer.get('B')!(1)
  t.answer.get('T')!(2)
  expect(await Promise.all([b, top])).toEqual([1, 2])
})

test('여러 번 붙어도 디버거를 듣는 것은 하나다', () => {
  const t = rig()
  const before = t.dbg.listenerCount('message')
  for (let i = 0; i < 20; i++) cdpOf(t.view)
  expect(t.dbg.listenerCount('message')).toBe(before)
})

test('뷰에서 페이지가 사라지면 아직 살아 있다고 해도 디버거를 부르지 않는다', async () => {
  const t = rig()
  Object.assign(t.view, { webContents: undefined })
  await expect(t.cdp.send('Overlay.disable')).rejects.toThrow('닫혔다')
  expect(t.answer.size).toBe(0)
})

test('iframe이 사라졌다는 소식을 전하는 도중에는 기다리던 명령을 실패시키지 않는다', async () => {
  const t = rig()
  t.target('attachedToTarget', 'a')
  let failed = false
  const sent = t.cdp.send('A', {}, 'a').catch(() => void (failed = true))
  t.target('detachedFromTarget', 'a')
  // 이어지는 코드가 같은 자리의 microtask에서 돌면 안 된다.
  await Promise.resolve().then(() => {})
  await new Promise<void>((r) => process.nextTick(r))
  expect(failed).toBe(false)
  await sent
  expect(failed).toBe(true)
})

test('로딩 중이면 끝날 때까지, 끝나지 않으면 정한 시간까지만 기다린다', async () => {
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
