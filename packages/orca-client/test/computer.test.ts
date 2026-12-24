import type { ComputerAction } from '@pitter/protocol'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const calls: { method: string; params: Record<string, unknown> }[] = []
let replies: Record<string, () => unknown>
vi.mock('../src/rpc.js', async (orig) => ({
  ...(await orig<typeof import('../src/rpc.js')>()),
  callOrcaRaw: async (_c: unknown, method: string, params: Record<string, unknown>) => {
    calls.push({ method, params })
    return replies[method]!()
  },
}))
const { computerNotSent, findElements, orcaComputer, showTree, treeElements } = await import('../src/computer.js')
const { OrcaRpcError, SendOutcomeUnknown } = await import('../src/errors.js')
const { UnexpectedOrcaResponse } = await import('../src/expect-shape.js')

const ok = (result: unknown) => () => ({ id: 'x', ok: true, result })
const state = (over: object = {}, snapshot: object = {}) => ({
  snapshot: {
    id: 's',
    app: { name: 'TextEdit', bundleId: 'com.apple.TextEdit', pid: 7 },
    window: { id: 3, title: '비밀 제목', width: 800, height: 600 },
    treeText: 'App=비밀\n\n0 window 비밀\n\t1 button 저장',
    elementCount: 2,
    focusedElementId: null,
    ...snapshot,
  },
  screenshot: null,
  screenshotStatus: { state: 'skipped', reason: 'no_screenshot_flag' },
  ...over,
})
const acted = state({
  action: { path: 'synthetic', delivery: 'background', verification: { state: 'verified', property: 'value' } },
})
const T = { app: 'pid:7', session: 'krill-1' }

beforeEach(() => {
  calls.length = 0
  replies = {}
})

test.each<[ComputerAction, string, object]>([
  [{ kind: 'click', element: 3 }, 'click', { elementIndex: 3 }],
  [
    { kind: 'click', at: { x: 1, y: 2 }, button: 'right', count: 2, with: 'Shift' },
    'click',
    { x: 1, y: 2, mouseButton: 'right', clickCount: 2, modifiers: 'Shift' },
  ],
  [{ kind: 'action', element: 3, name: 'Press' }, 'performSecondaryAction', { elementIndex: 3, action: 'Press' }],
  [{ kind: 'set', element: 3, text: '글' }, 'setValue', { elementIndex: 3, value: '글' }],
  [{ kind: 'type', text: '글' }, 'typeText', { text: '글' }],
  [{ kind: 'paste', text: '글' }, 'pasteText', { text: '글' }],
  [{ kind: 'key', key: 'Return' }, 'pressKey', { key: 'Return' }],
  [{ kind: 'key', key: '+' }, 'pressKey', { key: '+' }],
  [{ kind: 'key', key: 'CmdOrCtrl+A' }, 'hotkey', { key: 'CmdOrCtrl+A' }],
  [{ kind: 'scroll', element: 3, to: 'down', pages: 2 }, 'scroll', { elementIndex: 3, direction: 'down', pages: 2 }],
  [{ kind: 'drag', from: 1, to: 2 }, 'drag', { fromElementIndex: 1, toElementIndex: 2 }],
  [{ kind: 'drag', fromAt: { x: 1, y: 2 }, toAt: { x: 3, y: 4 } }, 'drag', { fromX: 1, fromY: 2, toX: 3, toY: 4 }],
])('동작 %j', async (action, method, params) => {
  replies[`computer.${method}`] = ok(acted)
  await orcaComputer.act({}, T, action)
  await orcaComputer.act({}, { ...T, window: 3, front: true }, action)
  expect(calls).toEqual([
    { method: `computer.${method}`, params: { ...T, noScreenshot: true, ...params } },
    { method: `computer.${method}`, params: { ...T, noScreenshot: true, windowId: 3, restoreWindow: true, ...params } },
  ])
})

test('요소에 바로 입력하지 못하는 orca에는 보내지 않는다(지금 포커스에 입력되기 때문이다)', async () => {
  replies['computer.capabilities'] = ok({ platform: 'win32', supports: { observation: {}, actions: {} } })
  const e = await orcaComputer.act({}, T, { kind: 'type', element: 1, text: '글' }).catch((x: unknown) => x)
  expect(e).toMatchObject({ code: 'unsupported_capability' })
  expect(calls.map((c) => c.method)).toEqual(['computer.capabilities'])
})

test('동작 결과: 확인됨, 확인 못 한 이유, 앞으로 나옴', async () => {
  replies['computer.click'] = ok(acted)
  expect(await orcaComputer.act({}, T, { kind: 'click', element: 1 })).toMatchObject({ verified: true, front: false })
  replies['computer.click'] = ok(
    state({ action: { delivery: 'foreground', verification: { state: 'unverified', reason: 'suspected_noop' } } }),
  )
  expect(await orcaComputer.act({}, T, { kind: 'click', element: 1 })).toMatchObject({
    verified: false,
    why: 'suspected_noop',
    front: true,
  })
  // 오래된 orca는 확인 결과를 주지 않는다. 성공으로 읽지 않는다.
  replies['computer.click'] = ok(state())
  expect(await orcaComputer.act({}, T, { kind: 'click', element: 1 })).toMatchObject({ verified: false, front: false })
})

test('읽기: 부탁할 때만 캡처를 찍고, 실패하면 이유를 준다', async () => {
  replies['computer.getAppState'] = ok(state())
  const r = await orcaComputer.read({}, { ...T, window: 3 }, { element: 5, shot: false })
  expect(r).toMatchObject({ app: { id: 'com.apple.TextEdit', pid: 7 }, window: { id: 3, width: 800 }, shot: null })
  expect(calls[0]!.params).toEqual({ ...T, windowId: 3, rootElementIndex: 5, noScreenshot: true })
  replies['computer.getAppState'] = ok(
    state({
      screenshot: { data: 'abc', format: 'jpeg', width: 400, height: 300, scale: 0.5 },
      screenshotStatus: { state: 'captured' },
    }),
  )
  const shot = await orcaComputer.read({}, T, { shot: true })
  expect(shot.shot).toEqual({ jpeg: 'abc', width: 400, height: 300, scale: 0.5 })
  expect(calls[1]!.params).toEqual({ ...T, noScreenshot: false, screenshotFormat: 'jpeg', screenshotMaxEdge: 1568 })
  replies['computer.getAppState'] = ok(
    state({ screenshotStatus: { state: 'failed', code: 'screenshot_failed', message: '안 됨' } }),
  )
  expect(await orcaComputer.read({}, T, { shot: true })).toMatchObject({ shot: null, shotFailed: 'screenshot_failed' })
})

test('모르는 응답: 메서드와 모양만 남기고 화면 내용은 남기지 않는다', async () => {
  replies['computer.getAppState'] = ok(state({}, { treeText: ['비밀 글'], 비밀키: 1 }))
  const e = (await orcaComputer.read({}, T, { shot: false }).catch((x: unknown) => x)) as Error
  expect(e).toBeInstanceOf(UnexpectedOrcaResponse)
  expect(e.message).toContain('computer.getAppState')
  expect(JSON.stringify([e.message, e, (e as { received?: unknown }).received])).not.toContain('비밀 ')
  expect((e as { received?: unknown }).received).toMatchObject({ snapshot: { treeText: ['string'] } })
})

test('보내기 직전에 부른 확인이 막으면 보내지 않는다', async () => {
  replies['computer.capabilities'] = ok({
    platform: 'darwin',
    supports: { observation: {}, actions: { typeTextElement: true } },
  })
  replies['computer.typeText'] = ok(acted)
  const stop = () => {
    expect(calls.map((c) => c.method)).toEqual(['computer.capabilities'])
    throw new Error('멈춤')
  }
  await expect(orcaComputer.act({}, T, { kind: 'type', element: 1, text: '글' }, stop)).rejects.toThrow('멈춤')
  expect(calls.map((c) => c.method)).toEqual(['computer.capabilities'])
})

test('해제된 연결은 전송 오류로 온다. 읽기와 동작 모두 unauthorized로 바꾼다', async () => {
  // orca 클라이언트가 실제로 던지는 모양(세 기기에서 확인).
  const gone = () => {
    throw Object.assign(new Error('Unauthorized ws://x'), { name: 'RemoteRuntimeClientError', code: 'unauthorized' })
  }
  replies['computer.listApps'] = gone
  replies['computer.click'] = gone
  for (const p of [orcaComputer.apps({}), orcaComputer.act({}, T, { kind: 'click', element: 1 })]) {
    const e = await p.then(
      () => undefined,
      (x: unknown) => x,
    )
    expect(e).toBeInstanceOf(OrcaRpcError)
    expect(e).toMatchObject({ code: 'unauthorized' })
    expect(String(e)).not.toContain('ws://')
    expect(computerNotSent(e)).toBe(true)
  }
})

test('앱과 창 목록, 권한 상태', async () => {
  replies['computer.listApps'] = ok({
    apps: [
      { name: 'A', bundleId: 'a.b', pid: 1, isRunning: true },
      { name: 'B', bundleId: null, pid: 2, isRunning: true },
      { name: 'C', bundleId: 'c', pid: 3, isRunning: false },
    ],
  })
  expect(await orcaComputer.apps({})).toEqual([
    { name: 'A', id: 'a.b', pid: 1 },
    { name: 'B', id: null, pid: 2 },
  ])
  replies['computer.permissionsStatus'] = ok({
    platform: 'darwin',
    permissions: [
      { id: 'accessibility', status: 'granted' },
      { id: 'screenshots', status: 'not-granted' },
    ],
    sessionLocked: true,
  })
  expect(await orcaComputer.info({})).toEqual({ platform: 'darwin', missing: ['screenshots'], locked: true })
})

describe('보내지 않은 것이 확실한 오류', () => {
  const rpc = (code: string, message = 'x') => new OrcaRpcError('computer.click', code, message)
  test.each([
    [rpc('background_unavailable'), true],
    [rpc('element_not_found'), true],
    [rpc('window_not_focused'), true],
    [rpc('window_not_focused', 'the click may already have been delivered'), false],
    [rpc('action_timeout'), false],
    // 동작을 보낸 뒤 창을 다시 읽다가도 난다.
    [rpc('window_not_found'), false],
    [rpc('app_not_found'), false],
    [rpc('screen_locked'), false],
    [rpc('permission_denied'), false],
    [rpc('app_not_found', 'the target app quit before input was delivered'), true],
    [rpc('window_not_found', 'window 3 of A is closed or cannot be read, so nothing was raised; run'), true],
    [rpc('accessibility_error'), false],
    [new SendOutcomeUnknown('computer.click', new Error()), false],
    [new UnexpectedOrcaResponse('computer.click', {}, []), false],
    [new Error('연결 거부'), true],
  ])('%s', (e, want) => expect(computerNotSent(e)).toBe(want))
})

describe('창 요소', () => {
  const tree = 'App=x\n\n0 window 메모\n\t1 group\n\t\t2 button (disabled) 저장\n둘째 줄\n\t3 button 닫기\n\nfooter'
  const els = treeElements(tree)

  test('찾은 요소를 조상과 함께 보인다', () => {
    expect(els.map((e) => [e.index, e.label])).toEqual([
      [0, 'window 메모'],
      [1, 'group'],
      [2, 'button (disabled) 저장'],
      [3, 'button 닫기'],
    ])
    expect(showTree(els, { find: '저장' })).toEqual({
      text: '0 window 메모\n\t1 group\n\t\t2 button (disabled) 저장\n둘째 줄',
      shown: 1,
      cut: false,
    })
    expect(showTree(els, { find: '없음' })).toEqual({ text: '', shown: 0, cut: false })
  })

  test('길면 요소 단위로 자른다', () => {
    expect(showTree(els, { max: 30 })).toEqual({ text: '0 window 메모\n\t1 group', shown: 2, cut: true })
    expect(showTree(els, {}).shown).toBe(4)
  })

  test('쓸 수 있는지는 orca가 준 번호로, 없으면 글로 안다', () => {
    expect(findElements(els, '저장', undefined)).toEqual({ found: 1, disabled: 1 })
    expect(findElements(els, '저장', [])).toEqual({ found: 1, disabled: 0 })
    expect(findElements(els, '닫기', undefined)).toEqual({ found: 1, disabled: 0 })
  })
})
