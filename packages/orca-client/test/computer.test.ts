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
    window: { id: 3, title: 'secret title', width: 800, height: 600 },
    treeText: 'App=secret\n\n0 window secret\n\t1 button Save',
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
  [{ kind: 'set', element: 3, text: 'text' }, 'setValue', { elementIndex: 3, value: 'text' }],
  [{ kind: 'type', text: 'text' }, 'typeText', { text: 'text' }],
  [{ kind: 'paste', text: 'text' }, 'pasteText', { text: 'text' }],
  [{ kind: 'key', key: 'Return' }, 'pressKey', { key: 'Return' }],
  [{ kind: 'key', key: '+' }, 'pressKey', { key: '+' }],
  [{ kind: 'key', key: 'CmdOrCtrl+A' }, 'hotkey', { key: 'CmdOrCtrl+A' }],
  [{ kind: 'scroll', element: 3, to: 'down', pages: 2 }, 'scroll', { elementIndex: 3, direction: 'down', pages: 2 }],
  [{ kind: 'drag', from: 1, to: 2 }, 'drag', { fromElementIndex: 1, toElementIndex: 2 }],
  [{ kind: 'drag', fromAt: { x: 1, y: 2 }, toAt: { x: 3, y: 4 } }, 'drag', { fromX: 1, fromY: 2, toX: 3, toY: 4 }],
])('action %j', async (action, method, params) => {
  replies[`computer.${method}`] = ok(acted)
  await orcaComputer.act({}, T, action)
  await orcaComputer.act({}, { ...T, window: 3, front: true }, action)
  expect(calls).toEqual([
    { method: `computer.${method}`, params: { ...T, noScreenshot: true, ...params } },
    { method: `computer.${method}`, params: { ...T, noScreenshot: true, windowId: 3, restoreWindow: true, ...params } },
  ])
})

test('does not send to an orca that cannot type straight into an element (because it would type into the current focus)', async () => {
  replies['computer.capabilities'] = ok({ platform: 'win32', supports: { observation: {}, actions: {} } })
  const e = await orcaComputer.act({}, T, { kind: 'type', element: 1, text: 'text' }).catch((x: unknown) => x)
  expect(e).toMatchObject({ code: 'unsupported_capability' })
  expect(calls.map((c) => c.method)).toEqual(['computer.capabilities'])
})

test('action result: verified, why it was not verified, brought to the front', async () => {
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
  // Older orca versions do not give a verification result. It is not read as success.
  replies['computer.click'] = ok(state())
  expect(await orcaComputer.act({}, T, { kind: 'click', element: 1 })).toMatchObject({ verified: false, front: false })
})

test('reading: takes a capture only when asked, and gives the reason if it fails', async () => {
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
    state({ screenshotStatus: { state: 'failed', code: 'screenshot_failed', message: 'failed' } }),
  )
  expect(await orcaComputer.read({}, T, { shot: true })).toMatchObject({ shot: null, shotFailed: 'screenshot_failed' })
})

test('unknown response: keeps only the method and shape, not the screen content', async () => {
  replies['computer.getAppState'] = ok(state({}, { treeText: ['secret text'], secretKey: 1 }))
  const e = (await orcaComputer.read({}, T, { shot: false }).catch((x: unknown) => x)) as Error
  expect(e).toBeInstanceOf(UnexpectedOrcaResponse)
  expect(e.message).toContain('computer.getAppState')
  expect(JSON.stringify([e.message, e, (e as { received?: unknown }).received])).not.toContain('secret ')
  expect((e as { received?: unknown }).received).toMatchObject({ snapshot: { treeText: ['string'] } })
})

test('does not send if the check called right before sending blocks it', async () => {
  replies['computer.capabilities'] = ok({
    platform: 'darwin',
    supports: { observation: {}, actions: { typeTextElement: true } },
  })
  replies['computer.typeText'] = ok(acted)
  const stop = () => {
    expect(calls.map((c) => c.method)).toEqual(['computer.capabilities'])
    throw new Error('stopped')
  }
  await expect(orcaComputer.act({}, T, { kind: 'type', element: 1, text: 'text' }, stop)).rejects.toThrow('stopped')
  expect(calls.map((c) => c.method)).toEqual(['computer.capabilities'])
})

test('a revoked connection arrives as a transport error. Both reads and actions turn it into unauthorized', async () => {
  // The shape the orca client actually throws (checked on three devices).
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

test('app and window lists, permission state', async () => {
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

describe('errors where it certainly was not sent', () => {
  const rpc = (code: string, message = 'x') => new OrcaRpcError('computer.click', code, message)
  test.each([
    [rpc('background_unavailable'), true],
    [rpc('element_not_found'), true],
    [rpc('window_not_focused'), true],
    [rpc('window_not_focused', 'the click may already have been delivered'), false],
    [rpc('action_timeout'), false],
    // Also occurs while rereading the window after sending the action.
    [rpc('window_not_found'), false],
    [rpc('app_not_found'), false],
    [rpc('screen_locked'), false],
    [rpc('permission_denied'), false],
    [rpc('app_not_found', 'the target app quit before input was delivered'), true],
    [rpc('window_not_found', 'window 3 of A is closed or cannot be read, so nothing was raised; run'), true],
    [rpc('accessibility_error'), false],
    [new SendOutcomeUnknown('computer.click', new Error()), false],
    [new UnexpectedOrcaResponse('computer.click', {}, []), false],
    [new Error('connection refused'), true],
  ])('%s', (e, want) => expect(computerNotSent(e)).toBe(want))
})

describe('window elements', () => {
  const tree =
    'App=x\n\n0 window Memo\n\t1 group\n\t\t2 button (disabled) Save\nsecond line\n\t3 button Close\n\nfooter'
  const els = treeElements(tree)

  test('shows the found elements together with their ancestors', () => {
    expect(els.map((e) => [e.index, e.label])).toEqual([
      [0, 'window Memo'],
      [1, 'group'],
      [2, 'button (disabled) Save'],
      [3, 'button Close'],
    ])
    expect(showTree(els, { find: 'Save' })).toEqual({
      text: '0 window Memo\n\t1 group\n\t\t2 button (disabled) Save\nsecond line',
      shown: 1,
      cut: false,
    })
    expect(showTree(els, { find: 'missing' })).toEqual({ text: '', shown: 0, cut: false })
  })

  test('cuts at element boundaries when long', () => {
    expect(showTree(els, { max: 30 })).toEqual({ text: '0 window Memo\n\t1 group', shown: 2, cut: true })
    expect(showTree(els, {}).shown).toBe(4)
  })

  test('knows whether an element can be used from the numbers orca gave, or from the text without them', () => {
    expect(findElements(els, 'Save', undefined)).toEqual({ found: 1, disabled: 1 })
    expect(findElements(els, 'Save', [])).toEqual({ found: 1, disabled: 0 })
    expect(findElements(els, 'Close', undefined)).toEqual({ found: 1, disabled: 0 })
    const one = (label: string) => findElements([{ index: 1, depth: 0, label, text: label }], '', undefined).disabled
    expect(one('button (selected, disabled) Save')).toBe(1)
    expect(one('text (not disabled) Save')).toBe(0)
    expect(one(`button (${'a, '.repeat(50_000)}`)).toBe(0)
  })
})
