import type { ComputerAction } from '@pitter/protocol'
import * as z from 'zod'
import { OrcaRpcError, SendOutcomeUnknown, transportError } from './errors.js'
import { expectShape, UnexpectedOrcaResponse } from './expect-shape.js'
import { orca } from './orca-runtime.js'
import { callOrcaRaw, resultOf, type OrcaConnection } from './rpc.js'

// Calls used by the pitter computer command. They work only over a connection that has the control permission (desktop-control).

const READ_MS = 20_000
/** Limit for calls that change something. */
const ACT_MS = 30_000
/** Long side of a capture. The size a model reads without downscaling. */
const SHOT_EDGE = 1568

export type OrcaApp = {
  name: string
  /** Bundle ID on macOS, process name on Windows. */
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
  /** Numbers of elements that cannot be used. Older orca versions do not give them. */
  disabled: number[] | undefined
  /** Not all elements of the window were read. */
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
/** Calls with the same session share element numbers. front brings the window to the front first. */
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

/** Only the shape, without values. Responses contain screen content and window titles. */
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

/** If the device revoked the connection, it arrives as a transport error rather than an orca answer. It was refused before sending. */
const call: typeof callOrcaRaw = (conn, method, params, options) =>
  callOrcaRaw(conn, method, params, options).catch((e: unknown) => {
    if ((e as { code?: unknown } | undefined)?.code !== 'unauthorized') throw e
    throw new OrcaRpcError(method, 'unauthorized', 'The connection was revoked.')
  })

async function ask<T>(conn: OrcaConnection, name: string, params: unknown, schema: z.ZodType<T>): Promise<T> {
  const method = `computer.${name}`
  return privately(method, resultOf(method, await call(conn, method, params, { timeoutMs: READ_MS })), schema)
}

/** A call that changes something. A transport error where delivery is unknown becomes SendOutcomeUnknown. */
async function change<T>(conn: OrcaConnection, name: string, params: unknown, schema: z.ZodType<T>): Promise<T> {
  const method = `computer.${name}`
  const r = await call(conn, method, params, { timeoutMs: ACT_MS }).catch((e: unknown) => {
    throw e instanceof OrcaRpcError ? e : transportError(method, e)
  })
  return privately(method, resultOf(method, r), schema)
}

/**
 * Codes with which orca refuses without sending anything. Codes not listed here are treated as possibly sent.
 * A missing app or window, a locked screen and a missing permission can also occur while rereading the window after the action was sent.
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

/** Whether the error means the action certainly did not reach the app. */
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

/** orca takes a single key (including +) and a combination through different methods. */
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
  /** Permissions and lock state. Also works over a connection without the control permission. */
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

  /** Running apps. */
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

  /** Whether this orca tells if an element can be used. */
  async tellsDisabled(conn: OrcaConnection): Promise<boolean> {
    return (await ask(conn, 'capabilities', {}, AbleShape)).supports.observation.disabledState === true
  },

  /** ready is called right before sending. If it throws, nothing is sent. */
  async act(
    conn: OrcaConnection,
    t: ComputerTarget,
    a: ComputerAction,
    ready?: () => void,
  ): Promise<OrcaComputerActed> {
    if (a.kind === 'type' && a.element !== undefined) {
      const { supports } = await ask(conn, 'capabilities', {}, AbleShape)
      // Older orca versions ignore the element number and type into the current focus.
      if (supports.actions.typeTextElement !== true)
        throw new OrcaRpcError(
          'computer.typeText',
          'unsupported_capability',
          'orca on this device cannot type into a chosen element. Click the element, then type without --element.',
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

  /** Starts an app in the background. app is a bundle ID or an executable path. */
  async launch(conn: OrcaConnection, app: string): Promise<{ app: OrcaApp; launched: boolean; front: boolean }> {
    const r = await change(conn, 'launchApp', { app }, LaunchShape)
    return { app: appOf(r.app), launched: r.launched, front: r.delivery === 'foreground' }
  },
}
export type OrcaComputer = typeof orcaComputer

/** One window element. label is the first line without the number (kind and name). */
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

/** Outputs the elements to show together with their ancestors. Past max characters, cuts at an element boundary. */
export function showTree(
  els: TreeElement[],
  { find, max = Infinity }: { find?: string | undefined; max?: number },
): { text: string; shown: number; cut: boolean } {
  const wanted = new Set(find === undefined ? els : matching(els, find))
  const lines: string[] = []
  /** Ancestors up to the current element, and whether each was already output. */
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

// The state follows the kind in parentheses (`button (selected, disabled) Save`).
function isDisabled(label: string): boolean {
  return [...label.matchAll(/\(([^()]*)\)/g)].some(([, state = '']) => {
    const words = state.split(', ')
    return words.includes('disabled') && words.every((w) => /^[a-z]+$/.test(w))
  })
}

/** Number of elements that contain the text, and how many of them cannot be used. */
export function findElements(
  els: TreeElement[],
  find: string,
  disabled: number[] | undefined,
): { found: number; disabled: number } {
  const hits = matching(els, find)
  return {
    found: hits.length,
    disabled: hits.filter((e) => (disabled ? disabled.includes(e.index) : isDisabled(e.label))).length,
  }
}
