import * as z from 'zod'
import { CLI_WAIT_SLICE_MS } from './cli.js'

// pitter computer: 허용한 앱의 창을 읽고 조작한다(설계: krill-cli-computer).

/** 화면에 보여도 되는 이유 글의 길이. */
const Reason = z
  .string()
  .max(500)
  .refine((s) => s.trim() !== '', '이유가 비어 있다.')
const Index = z.int().min(0)
const Point = z.object({ x: z.number().finite(), y: z.number().finite() }).strict()
const Words = z.string().min(1).max(100_000)
const KeySpec = z.string().min(1).max(100)

/** element와 at 가운데 하나. */
const oneSpot = (a: { element?: number | undefined; at?: unknown }) =>
  (a.element === undefined) !== (a.at === undefined)
const ONE_SPOT = { message: '요소 번호나 좌표 하나가 필요하다.' }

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

/** 동작 하나. */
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
    { message: '시작과 끝을 모두 요소 번호로, 또는 모두 좌표로 준다.' },
  ),
])
export type ComputerAction = z.infer<typeof ComputerAction>
export type ComputerActionKind = ComputerAction['kind']

/** 명령이 가리키는 앱. me는 채팅의 에이전트가 아는 자기 세션 ID, host가 없으면 부른 기기다. */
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
/** 조건 하나가 맞을 때까지 기다린다. */
export const CliComputerWait = z
  .object({
    ...target,
    window,
    until: z.object({ kind: z.enum(['text', 'enabled', 'title']), value: z.string().min(1).max(500) }).strict(),
    timeoutMs,
  })
  .strict()
export type CliComputerWait = z.infer<typeof CliComputerWait>
/** front: 뒤에서 할 수 없는 동작을 창을 앞으로 가져와 한다. 사용자에게 그때마다 묻는다. */
export const CliComputerAct = z
  .object({
    ...target,
    window,
    action: ComputerAction,
    front: z.object({ reason: Reason, timeoutMs }).strict().optional(),
  })
  .strict()
export type CliComputerAct = z.infer<typeof CliComputerAct>

/** 허용한 앱. id는 macOS의 번들 ID나 Windows의 프로세스 이름. */
export const ComputerAppRef = z.object({ id: z.string(), name: z.string() })
export type ComputerAppRef = z.infer<typeof ComputerAppRef>

const at = { hostId: z.string(), host: z.string() }
export const CliComputerApp = z.object({
  id: z.string(),
  name: z.string(),
  pid: z.number(),
  /** 항상 막는 앱. */
  blocked: z.boolean(),
})
export type CliComputerApp = z.infer<typeof CliComputerApp>
export const CliComputerApps = z.object({ ...at, apps: z.array(CliComputerApp) })
export type CliComputerApps = z.infer<typeof CliComputerApps>

/** waiting: 사용자의 답을 아직 기다린다. */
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
  /** 이미 켜져 있었으면 false. */
  opened: z.boolean(),
  /** 켜면서 화면 앞으로 나왔다. */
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
  /** 화면 요소. 한 줄에 하나이고 번호로 시작한다. */
  tree: z.string(),
  /** 창의 요소 수와 tree에 넣은 수(조상은 세지 않는다). */
  total: z.number(),
  shown: z.number(),
  /** 길어서 뒤를 잘랐다. */
  cut: z.boolean(),
  /** orca가 창의 요소를 다 읽지 않았다. */
  partial: z.boolean(),
  shot: z.object({ jpeg: z.string(), width: z.number(), height: z.number(), scale: z.number() }).nullable(),
  /** 부탁한 캡처를 찍지 못했다. */
  shotFailed: z.string().optional(),
})
export type CliComputerView = z.infer<typeof CliComputerView>

export const CliComputerActed = z.discriminatedUnion('state', [
  z.object({ state: z.literal('waiting'), ...at, app: ComputerAppRef }),
  z.object({
    state: z.literal('sent'),
    /** 값을 다시 읽어 맞는 것을 확인했다. */
    verified: z.boolean(),
    /** 확인하지 못한 이유(orca가 준 값). */
    why: z.string().optional(),
    /** 앱이 화면 앞으로 나왔다. */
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

/** 카드와 표시가 속한 채팅. */
type Chat = { session: { hostId: string; sessionId: string } }
type Where = { hostId: string; host: string; app: ComputerAppRef }

/** 사용자의 답을 기다리는 부탁. */
export type ComputerAsk = { id: string; reason: string } & Chat &
  Where &
  (
    | {
        kind: 'use'
        running: boolean
        /** 꺼져 있을 때 켤 값(번들 ID나 실행 파일 경로). 켜진 앱이어도 경로를 받았으면 있다. */
        launch?: string
        /** 브라우저는 열린 모든 탭에 통한다. */
        browser: boolean
      }
    | {
        kind: 'front'
        action: ComputerActionKind
        /** 누를 요소의 내용이나 좌표, 키. */
        on?: string
        /** 입력할 글자 수. */
        chars?: number
      }
  )

/** 채팅이 쓰고 있거나 거절당한 앱. */
export type ComputerUse = { id: string; state: 'allowed' | 'denied' } & Chat & Where

export type ComputerSnapshot = { asks: ComputerAsk[]; uses: ComputerUse[] }
export type ComputerServerMessage = { v: 1; type: 'computer.changed' } & ComputerSnapshot

export const ComputerAnswer = z.object({ allow: z.boolean() }).strict()
export const ComputerStop = z.object({ hostId: z.string().min(1), sessionId: z.string().min(1) }).strict()

/** 코드가 없으면 이 컴퓨터다. orca pair가 낸 JSON을 통째로 붙여도 된다. */
export const HostComputerEnable = z.object({ code: z.string().min(1).max(20_000).optional() }).strict()

/** 설정의 앱 조작 허용. */
export type HostComputer = {
  on: boolean
  /** 다른 기기에서 켤 때 그 기기에서 실행할 명령. */
  pair?: string
  /** 켜져 있지만 빠진 macOS 권한. */
  missing?: ('accessibility' | 'screenshots')[]
  /** 켜져 있지만 지금 쓸 수 없는 이유. */
  error?: string
}
/** 껐다. revoke는 그 기기에 남은 권한을 없애는 명령. */
export type HostComputerOff = { revoke?: string }
