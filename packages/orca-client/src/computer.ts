import type { ComputerAction } from '@pitter/protocol'
import * as z from 'zod'
import { OrcaRpcError, SendOutcomeUnknown, transportError } from './errors.js'
import { expectShape, UnexpectedOrcaResponse } from './expect-shape.js'
import { orca } from './orca-runtime.js'
import { callOrcaRaw, resultOf, type OrcaConnection } from './rpc.js'

// pitter computer 명령이 쓰는 호출. 조작 권한(desktop-control)이 든 연결로만 된다.

const READ_MS = 20_000
/** 무엇을 바꾸는 호출의 제한. */
const ACT_MS = 30_000
/** 캡처의 긴 변. 모델이 줄이지 않고 읽는 크기다. */
const SHOT_EDGE = 1568

export type OrcaApp = {
  name: string
  /** macOS의 번들 ID, Windows의 프로세스 이름. */
  id: string | null
  pid: number
}
export type OrcaAppWindow = {
  id: number | null
  title: string
  width: number
  height: number
  main: boolean
  minimized: boolean
}
export type OrcaComputerState = {
  app: OrcaApp
  window: Pick<OrcaAppWindow, 'id' | 'title' | 'width' | 'height'>
  treeText: string
  /** 쓸 수 없는 요소의 번호. 오래된 orca는 주지 않는다. */
  disabled: number[] | undefined
  /** 창의 요소를 다 읽지 않았다. */
  partial: boolean
  shot: { jpeg: string; width: number; height: number; scale: number } | null
  shotFailed?: string
}
export type OrcaComputerActed = { state: OrcaComputerState; verified: boolean; why?: string; front: boolean }
export type OrcaComputerInfo = {
  platform: string
  missing: ('accessibility' | 'screenshots')[]
  locked: boolean
}
/** session이 같은 호출끼리 요소 번호를 나눠 쓴다. front면 창을 앞으로 가져와 한다. */
export type ComputerTarget = { app: string; session: string; window?: number; front?: boolean }

const AppShape = z.object({ name: z.string(), bundleId: z.string().nullish(), pid: z.number() })
const AppsShape = z.object({ apps: z.array(AppShape.extend({ isRunning: z.boolean() })) })
const WindowShape = z.object({ id: z.number().nullish(), title: z.string(), width: z.number(), height: z.number() })
const WindowsShape = z.object({
  app: AppShape,
  windows: z.array(WindowShape.extend({ isMain: z.boolean().nullish(), isMinimized: z.boolean().nullish() })),
})
const StateShape = z.object({
  snapshot: z.object({
    app: AppShape,
    window: WindowShape,
    treeText: z.string(),
    disabledElementIndexes: z.array(z.number()).optional(),
    truncation: z.object({ truncated: z.boolean() }).optional(),
  }),
  screenshot: z
    .object({ data: z.string().optional(), width: z.number(), height: z.number(), scale: z.number() })
    .nullable(),
  screenshotStatus: z.object({ state: z.string(), code: z.string().optional() }),
})
const ActedShape = StateShape.extend({
  action: z
    .object({
      delivery: z.string().optional(),
      verification: z.object({ state: z.string(), reason: z.string().optional() }).optional(),
    })
    .optional(),
})
const LaunchShape = z.object({ app: AppShape, launched: z.boolean(), delivery: z.string() })
const InfoShape = z.object({
  platform: z.string(),
  permissions: z.array(z.object({ id: z.string(), status: z.string() })),
  sessionLocked: z.boolean().optional(),
})
const AbleShape = z.object({
  supports: z.object({
    observation: z.object({ disabledState: z.boolean().optional() }),
    actions: z.object({ typeTextElement: z.boolean().optional() }),
  }),
})

/** 값은 빼고 모양만. 응답에는 화면 내용과 창 제목이 들어 있다. */
function shapeOf(v: unknown): unknown {
  if (Array.isArray(v)) return v.length ? [shapeOf(v[0])] : []
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shapeOf(x)]))
  return v === null ? 'null' : typeof v
}

function privately<T>(method: string, value: unknown, schema: z.ZodType<T>): T {
  try {
    return expectShape(method, value, schema)
  } catch (e) {
    throw e instanceof UnexpectedOrcaResponse ? new UnexpectedOrcaResponse(method, shapeOf(value), e.issues) : e
  }
}

/** 그 기기에서 연결을 해제했으면 orca의 답이 아니라 전송 오류로 온다. 보내기 전에 거절된 것이다. */
const call: typeof callOrcaRaw = (conn, method, params, options) =>
  callOrcaRaw(conn, method, params, options).catch((e: unknown) => {
    if ((e as { code?: unknown } | undefined)?.code !== 'unauthorized') throw e
    throw new OrcaRpcError(method, 'unauthorized', '연결이 해제됐다.')
  })

async function ask<T>(conn: OrcaConnection, name: string, params: unknown, schema: z.ZodType<T>): Promise<T> {
  const method = `computer.${name}`
  return privately(method, resultOf(method, await call(conn, method, params, { timeoutMs: READ_MS })), schema)
}

/** 무엇을 바꾸는 호출. 닿았는지 모르는 전송 오류는 SendOutcomeUnknown이다. */
async function change<T>(conn: OrcaConnection, name: string, params: unknown, schema: z.ZodType<T>): Promise<T> {
  const method = `computer.${name}`
  const r = await call(conn, method, params, { timeoutMs: ACT_MS }).catch((e: unknown) => {
    throw e instanceof OrcaRpcError ? e : transportError(method, e)
  })
  return privately(method, resultOf(method, r), schema)
}

/**
 * orca가 아무것도 보내지 않고 거절하는 코드. 여기 없는 것은 보냈을 수 있다고 본다.
 * 앱·창이 없음, 잠김, 권한 없음은 동작을 보낸 뒤 창을 다시 읽다가도 난다.
 */
const NOT_SENT = new Set([
  'action_not_supported',
  'app_blocked',
  'background_unavailable',
  'element_not_clickable',
  'element_not_enabled',
  'element_not_found',
  'forbidden',
  'invalid_argument',
  'system_shortcut_blocked',
  'unauthorized',
  'unsupported_capability',
  'value_not_settable',
  'window_not_focused',
  'window_stale',
])

/** 동작이 앱에 가지 않은 것이 확실한 오류인가. */
export function computerNotSent(e: unknown): boolean {
  if (e instanceof OrcaRpcError)
    return (
      (NOT_SENT.has(e.code) && !e.message.includes('may already have been delivered')) ||
      /before input was delivered|nothing was raised/.test(e.message)
    )
  return !(e instanceof SendOutcomeUnknown || e instanceof UnexpectedOrcaResponse)
}

const appOf = (a: z.infer<typeof AppShape>): OrcaApp => ({ name: a.name, id: a.bundleId || null, pid: a.pid })

const stateOf = ({
  snapshot: s,
  screenshot: p,
  screenshotStatus: st,
}: z.infer<typeof StateShape>): OrcaComputerState => ({
  app: appOf(s.app),
  window: { id: s.window.id ?? null, title: s.window.title, width: s.window.width, height: s.window.height },
  treeText: s.treeText,
  disabled: s.disabledElementIndexes,
  partial: s.truncation?.truncated ?? false,
  shot: p?.data ? { jpeg: p.data, width: p.width, height: p.height, scale: p.scale } : null,
  ...(st.state === 'failed' ? { shotFailed: st.code ?? 'screenshot_failed' } : {}),
})

const targetOf = ({ app, session, window, front }: ComputerTarget) => ({
  app,
  session,
  ...(window === undefined ? {} : { windowId: window }),
  ...(front ? { restoreWindow: true } : {}),
})

const spot = (a: { element?: number | undefined; at?: { x: number; y: number } | undefined }) =>
  a.at ? { x: a.at.x, y: a.at.y } : { elementIndex: a.element }

/** 한 키(+ 포함)와 조합을 orca는 다른 메서드로 받는다. */
const isChord = (key: string) => key.trim() !== '+' && key.includes('+')

function callFor(a: ComputerAction): [method: string, params: object] {
  switch (a.kind) {
    case 'click':
      return [
        'click',
        {
          ...spot(a),
          ...(a.button ? { mouseButton: a.button } : {}),
          ...(a.count ? { clickCount: a.count } : {}),
          ...(a.with ? { modifiers: a.with } : {}),
        },
      ]
    case 'action':
      return ['performSecondaryAction', { elementIndex: a.element, action: a.name }]
    case 'set':
      return ['setValue', { elementIndex: a.element, value: a.text }]
    case 'type':
      return ['typeText', { ...(a.element === undefined ? {} : { elementIndex: a.element }), text: a.text }]
    case 'paste':
      return ['pasteText', { text: a.text }]
    case 'key':
      return [isChord(a.key) ? 'hotkey' : 'pressKey', { key: a.key }]
    case 'scroll':
      return ['scroll', { ...spot(a), direction: a.to, ...(a.pages ? { pages: a.pages } : {}) }]
    case 'drag':
      return [
        'drag',
        a.fromAt && a.toAt
          ? { fromX: a.fromAt.x, fromY: a.fromAt.y, toX: a.toAt.x, toY: a.toAt.y }
          : { fromElementIndex: a.from, toElementIndex: a.to },
      ]
  }
}

export const orcaComputer = {
  /** 권한과 잠금. 조작 권한이 없는 연결로도 된다. */
  async info(conn: OrcaConnection): Promise<OrcaComputerInfo> {
    const r = await ask(conn, 'permissionsStatus', {}, InfoShape)
    return {
      platform: r.platform,
      missing: (['accessibility', 'screenshots'] as const).filter((id) =>
        r.permissions.some((p) => p.id === id && p.status !== 'granted' && p.status !== 'unsupported'),
      ),
      locked: r.sessionLocked ?? false,
    }
  },

  /** 실행 중인 앱. */
  async apps(conn: OrcaConnection): Promise<OrcaApp[]> {
    return (await ask(conn, 'listApps', {}, AppsShape)).apps.filter((a) => a.isRunning).map(appOf)
  },

  async windows(conn: OrcaConnection, app: string): Promise<{ app: OrcaApp; windows: OrcaAppWindow[] }> {
    const r = await ask(conn, 'listWindows', { app }, WindowsShape)
    return {
      app: appOf(r.app),
      windows: r.windows.map((w) => ({
        id: w.id ?? null,
        title: w.title,
        width: w.width,
        height: w.height,
        main: w.isMain ?? false,
        minimized: w.isMinimized ?? false,
      })),
    }
  },

  async read(
    conn: OrcaConnection,
    t: ComputerTarget,
    q: { element?: number | undefined; shot: boolean },
  ): Promise<OrcaComputerState> {
    const shot = q.shot
      ? { noScreenshot: false, screenshotFormat: 'jpeg', screenshotMaxEdge: SHOT_EDGE }
      : { noScreenshot: true }
    const params = { ...targetOf(t), ...(q.element === undefined ? {} : { rootElementIndex: q.element }), ...shot }
    return stateOf(await ask(conn, 'getAppState', params, StateShape))
  },

  /** 요소를 쓸 수 있는지 알려 주는 orca인가. */
  async tellsDisabled(conn: OrcaConnection): Promise<boolean> {
    return (await ask(conn, 'capabilities', {}, AbleShape)).supports.observation.disabledState === true
  },

  /** ready는 보내기 직전에 부른다. 던지면 보내지 않는다. */
  async act(
    conn: OrcaConnection,
    t: ComputerTarget,
    a: ComputerAction,
    ready?: () => void,
  ): Promise<OrcaComputerActed> {
    if (a.kind === 'type' && a.element !== undefined) {
      const { supports } = await ask(conn, 'capabilities', {}, AbleShape)
      // 오래된 orca는 요소 번호를 무시하고 지금 포커스에 입력한다.
      if (supports.actions.typeTextElement !== true)
        throw new OrcaRpcError(
          'computer.typeText',
          'unsupported_capability',
          '이 기기의 orca는 요소를 골라 입력하지 못한다. 요소를 click한 뒤 --element 없이 입력한다.',
        )
    }
    const [name, params] = callFor(a)
    ready?.()
    const r = await change(conn, name, { ...targetOf(t), noScreenshot: true, ...params }, ActedShape)
    const v = r.action?.verification
    return {
      state: stateOf(r),
      verified: v?.state === 'verified',
      ...(v && v.state !== 'verified' && v.reason ? { why: v.reason } : {}),
      front: r.action?.delivery === 'foreground',
    }
  },

  /** 앱을 뒤에서 켠다. app은 번들 ID나 실행 파일 경로. */
  async launch(conn: OrcaConnection, app: string): Promise<{ app: OrcaApp; launched: boolean; front: boolean }> {
    const r = await change(conn, 'launchApp', { app }, LaunchShape)
    return { app: appOf(r.app), launched: r.launched, front: r.delivery === 'foreground' }
  },
}
export type OrcaComputer = typeof orcaComputer

/** 창 요소 하나. label은 번호를 뺀 첫 줄(종류와 이름). */
export type TreeElement = { index: number; depth: number; label: string; text: string }

export const treeElements = (treeText: string): TreeElement[] =>
  orca.parseComputerTreeText(treeText).elements.map((e) => ({
    index: e.index,
    depth: e.depth,
    label: e.lines[0]!.trimStart().replace(/^\d+ ?/, ''),
    text: e.lines.join('\n'),
  }))

const matching = (els: TreeElement[], find: string) => {
  const needle = find.toLowerCase()
  return els.filter((e) => e.label.toLowerCase().includes(needle))
}

/** 보일 요소를 조상과 함께 낸다. max 글자를 넘으면 요소 단위로 자른다. */
export function showTree(
  els: TreeElement[],
  { find, max = Infinity }: { find?: string | undefined; max?: number },
): { text: string; shown: number; cut: boolean } {
  const wanted = new Set(find === undefined ? els : matching(els, find))
  const lines: string[] = []
  /** 지금 요소까지의 조상과, 이미 냈는지. */
  const path: ({ e: TreeElement; out: boolean } | undefined)[] = []
  let size = 0
  let shown = 0
  for (const e of els) {
    path.length = Math.min(path.length, e.depth)
    const here = { e, out: wanted.has(e) }
    if (here.out) {
      const above = path.filter((p) => p && !p.out)
      const add = [...above.map((p) => p!.e.text.split('\n')[0]!), e.text].join('\n')
      size += add.length + 1
      if (size > max) return { text: lines.join('\n'), shown, cut: true }
      for (const p of above) p!.out = true
      lines.push(add)
      shown++
    }
    path[e.depth] = here
  }
  return { text: lines.join('\n'), shown, cut: false }
}

// 종류 뒤의 괄호에 상태가 온다(`button (selected, disabled) 저장`).
const DISABLED = /\((?:[a-z]+, )*disabled(?:, [a-z]+)*\)/

/** 글이 든 요소 수와 그 가운데 쓸 수 없는 것의 수. */
export function findElements(
  els: TreeElement[],
  find: string,
  disabled: number[] | undefined,
): { found: number; disabled: number } {
  const hits = matching(els, find)
  return {
    found: hits.length,
    disabled: hits.filter((e) => (disabled ? disabled.includes(e.index) : DISABLED.test(e.label))).length,
  }
}
