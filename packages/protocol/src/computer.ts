import * as z from 'zod'
import { CLI_WAIT_SLICE_MS } from './cli.js'

// pitter computer: reads and controls windows of allowed apps (design: krill-cli-computer).

/** Length of reason text that may be shown on screen. */
const Reason = z
  .string()
  .max(500)
  .refine((s) => s.trim() !== '', 'The reason is empty.')
const Index = z.int().min(0)
const Point = z.object({ x: z.number().finite(), y: z.number().finite() }).strict()
const Words = z.string().min(1).max(100_000)
const KeySpec = z.string().min(1).max(100)

/** Either element or at. */
const oneSpot = (a: { element?: number | undefined; at?: unknown }) =>
  (a.element === undefined) !== (a.at === undefined)
const ONE_SPOT = { message: 'One element number or coordinate is required.' }

const Click = z
  .object({
    kind: z.literal('click'),
    element: Index.optional(),
    at: Point.optional(),
    button: z.enum(['right', 'middle']).optional(),
    count: z.int().min(2).max(3).optional(),
    with: KeySpec.optional(),
  })
  .strict()
const Scroll = z
  .object({
    kind: z.literal('scroll'),
    element: Index.optional(),
    at: Point.optional(),
    to: z.enum(['up', 'down', 'left', 'right']),
    pages: z.number().positive().max(50).optional(),
  })
  .strict()
const Drag = z
  .object({
    kind: z.literal('drag'),
    from: Index.optional(),
    to: Index.optional(),
    fromAt: Point.optional(),
    toAt: Point.optional(),
  })
  .strict()

/** One action. */
export const ComputerAction = z.union([
  Click.refine(oneSpot, ONE_SPOT),
  z.object({ kind: z.literal('action'), element: Index, name: z.string().min(1).max(200) }).strict(),
  z.object({ kind: z.literal('set'), element: Index, text: Words }).strict(),
  z.object({ kind: z.literal('type'), element: Index.optional(), text: Words }).strict(),
  z.object({ kind: z.literal('paste'), text: Words }).strict(),
  z.object({ kind: z.literal('key'), key: KeySpec }).strict(),
  Scroll.refine(oneSpot, ONE_SPOT),
  Drag.refine(
    (d) =>
      d.from !== undefined && d.to !== undefined
        ? !d.fromAt && !d.toAt
        : d.from === undefined && d.to === undefined && !!d.fromAt && !!d.toAt,
    { message: 'Give both the start and the end as element numbers, or both as coordinates.' },
  ),
])
export type ComputerAction = z.infer<typeof ComputerAction>
export type ComputerActionKind = ComputerAction['kind']

/** The app a command points to. me is the agent's own session ID, which chat agents know, and without host it is the calling device. */
const target = {
  me: z.string().min(1),
  host: z.string().min(1).optional(),
  app: z.string().trim().min(1).max(1000),
}
const timeoutMs = z.int().min(1).max(CLI_WAIT_SLICE_MS)
const window = z.int().optional()

export const CliComputerUse = z.object({ ...target, reason: Reason, timeoutMs }).strict()
export type CliComputerUse = z.infer<typeof CliComputerUse>
export const CliComputerTarget = z.object(target).strict()
export type CliComputerTarget = z.infer<typeof CliComputerTarget>
export const CliComputerLook = z
  .object({
    ...target,
    window,
    element: Index.optional(),
    find: z.string().min(1).max(500).optional(),
    shot: z.boolean(),
  })
  .strict()
export type CliComputerLook = z.infer<typeof CliComputerLook>
/** Waits until one condition is met. */
export const CliComputerWait = z
  .object({
    ...target,
    window,
    until: z.object({ kind: z.enum(['text', 'enabled', 'title']), value: z.string().min(1).max(500) }).strict(),
    timeoutMs,
  })
  .strict()
export type CliComputerWait = z.infer<typeof CliComputerWait>
/** front: brings the window to the front for an action that cannot be done in the background. The user is asked every time. */
export const CliComputerAct = z
  .object({
    ...target,
    window,
    action: ComputerAction,
    front: z.object({ reason: Reason, timeoutMs }).strict().optional(),
  })
  .strict()
export type CliComputerAct = z.infer<typeof CliComputerAct>

/** An allowed app. id is a bundle ID on macOS or a process name on Windows. */
export const ComputerAppRef = z.object({ id: z.string(), name: z.string() })
export type ComputerAppRef = z.infer<typeof ComputerAppRef>

const at = { hostId: z.string(), host: z.string() }
export const CliComputerApp = z.object({
  id: z.string(),
  name: z.string(),
  pid: z.number(),
  /** Apps that are always blocked. */
  blocked: z.boolean(),
})
export type CliComputerApp = z.infer<typeof CliComputerApp>
export const CliComputerApps = z.object({ ...at, apps: z.array(CliComputerApp) })
export type CliComputerApps = z.infer<typeof CliComputerApps>

/** waiting: still waiting for the user's answer. */
export const CliComputerUsed = z.object({
  ...at,
  app: ComputerAppRef,
  running: z.boolean(),
  state: z.enum(['allowed', 'waiting']),
})
export type CliComputerUsed = z.infer<typeof CliComputerUsed>

export const CliComputerOpened = z.object({
  ...at,
  app: ComputerAppRef,
  /** false if it was already running. */
  opened: z.boolean(),
  /** It came to the front while opening. */
  front: z.boolean(),
})
export type CliComputerOpened = z.infer<typeof CliComputerOpened>

export const CliComputerWindow = z.object({
  id: z.number().nullable(),
  title: z.string(),
  width: z.number(),
  height: z.number(),
  main: z.boolean(),
  minimized: z.boolean(),
})
export type CliComputerWindow = z.infer<typeof CliComputerWindow>
export const CliComputerWindows = z.object({ ...at, app: ComputerAppRef, windows: z.array(CliComputerWindow) })
export type CliComputerWindows = z.infer<typeof CliComputerWindows>

export const CliComputerView = z.object({
  ...at,
  app: ComputerAppRef,
  window: CliComputerWindow.pick({ id: true, title: true, width: true, height: true }),
  /** Screen elements, one per line, starting with a number. */
  tree: z.string(),
  /** Number of elements in the window and number included in tree (ancestors are not counted). */
  total: z.number(),
  shown: z.number(),
  /** It was long, so the end was cut. */
  cut: z.boolean(),
  /** orca did not read all elements of the window. */
  partial: z.boolean(),
  shot: z.object({ jpeg: z.string(), width: z.number(), height: z.number(), scale: z.number() }).nullable(),
  /** The requested capture could not be taken. */
  shotFailed: z.string().optional(),
})
export type CliComputerView = z.infer<typeof CliComputerView>

export const CliComputerActed = z.discriminatedUnion('state', [
  z.object({ state: z.literal('waiting'), ...at, app: ComputerAppRef }),
  z.object({
    state: z.literal('sent'),
    /** Read the value again and confirmed that it matches. */
    verified: z.boolean(),
    /** Why it could not be confirmed (value given by orca). */
    why: z.string().optional(),
    /** The app came to the front. */
    front: z.boolean(),
    view: CliComputerView,
  }),
])
export type CliComputerActed = z.infer<typeof CliComputerActed>

export const CliComputerWaited = z.object({
  found: z.boolean(),
  view: CliComputerView.optional(),
  windows: z.array(CliComputerWindow).optional(),
})
export type CliComputerWaited = z.infer<typeof CliComputerWaited>

/** The chat that the card and the indicator belong to. */
type Chat = { session: { hostId: string; sessionId: string } }
type Where = { hostId: string; host: string; app: ComputerAppRef }

/** A request waiting for the user's answer. */
export type ComputerAsk = { id: string; reason: string } & Chat &
  Where &
  (
    | {
        kind: 'use'
        running: boolean
        /** Value for launching it when it is not running (bundle ID or executable path). Present for a running app too, if a path was given. */
        launch?: string
        /** For a browser, this applies to every open tab. */
        browser: boolean
      }
    | {
        kind: 'front'
        action: ComputerActionKind
        /** Contents or coordinates of the element to press, or the key. */
        on?: string
        /** Number of characters to type. */
        chars?: number
      }
  )

/** Apps that the chat is using or was refused. */
export type ComputerUse = { id: string; state: 'allowed' | 'denied' } & Chat & Where

export type ComputerSnapshot = { asks: ComputerAsk[]; uses: ComputerUse[] }
export type ComputerServerMessage = { v: 1; type: 'computer.changed' } & ComputerSnapshot

export const ComputerAnswer = z.object({ allow: z.boolean() }).strict()
export const ComputerStop = z.object({ hostId: z.string().min(1), sessionId: z.string().min(1) }).strict()

/** Without a code, it is this computer. The whole JSON printed by orca pair can be pasted too. */
export const HostComputerEnable = z.object({ code: z.string().min(1).max(20_000).optional() }).strict()

/** Allow app control in the settings. */
export type HostComputer = {
  on: boolean
  /** When turning it on from another device, the command to run on that device. */
  pair?: string
  /** macOS permissions that are missing although it is on. */
  missing?: ('accessibility' | 'screenshots')[]
  /** Why it cannot be used now although it is on. */
  error?: string
}
/** Turned off. revoke is the command that removes the permission left on that device. */
export type HostComputerOff = { revoke?: string }
