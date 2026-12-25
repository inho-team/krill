import * as z from 'zod'
import { HostSummary } from './hosts.js'
import { OLD_TICKET_KEY_PREFIX, TICKET_KEY_PREFIX, TICKET_STATUSES, TicketInput } from './ticket.js'

/** 서버가 데이터 폴더의 cli.json에 쓰는 명령 접속 정보. 앱을 켤 때마다 새로 만든다. */
export const CliConnection = z.object({ v: z.literal(1), url: z.url(), token: z.string().min(1) })
export type CliConnection = z.infer<typeof CliConnection>

/** pitter 명령을 쓰도록 등록한 다른 기기. everywhere면 다른 기기에서도 에이전트를 시작하고 터미널을 쓴다. */
export const CliDevice = z.object({
  hostId: z.string(),
  createdAt: z.number(),
  lastUsedAt: z.number().nullable(),
  everywhere: z.boolean(),
})
export type CliDevice = z.infer<typeof CliDevice>

/** 다른 기기에서 실행할 설치 명령. 코드는 expiresAt까지 한 번만 쓴다. */
export const CliInstall = z.object({ code: z.string(), expiresAt: z.number(), mac: z.string(), windows: z.string() })
export type CliInstall = z.infer<typeof CliInstall>

/** 다른 기기에 놓을 파일. 이름은 '/'로 나눈 상대 경로이고, version은 내용으로 정해진다. */
export const CliBundle = z.object({
  version: z.string().regex(/^[0-9a-f]{16}$/),
  files: z.record(z.string(), z.string()),
})
export type CliBundle = z.infer<typeof CliBundle>

export const CliClaimed = z.object({ token: z.string().min(1), hostId: z.string().min(1) })
export type CliClaimed = z.infer<typeof CliClaimed>

/** 다른 기기에 준 명령 묶음의 버전을 알리는 응답 머리글. */
export const CLI_VERSION_HEADER = 'x-pitter-cli'
/** 이름을 바꾸기 전에 설치한 명령이 읽는 머리글. 새 버전이 있다는 것을 알 수 있게 함께 보낸다. */
export const OLD_CLI_VERSION_HEADER = 'x-krill-cli'

/** 명령으로 만들 때 받는 값. 길이 제한은 화면(TicketInput)과 같다. */
export const CliTicketCreate = TicketInput.pick({ title: true, body: true }).strict()
export type CliTicketCreate = z.infer<typeof CliTicketCreate>

/** 명령으로 고칠 수 있는 값은 상태와 링크뿐이다. */
export const CliTicketUpdate = TicketInput.pick({ status: true, link: true })
  .strict()
  .refine((p) => p.status !== undefined || p.link !== undefined, '상태나 링크가 필요하다.')
export type CliTicketUpdate = z.infer<typeof CliTicketUpdate>

/** 명령에 보이는 티켓. 담당은 팀원 이름으로 낸다. */
export const CliTicket = z.object({
  key: z.string(),
  title: z.string(),
  body: z.string(),
  tag: z.string(),
  status: z.enum(TICKET_STATUSES),
  assignee: z.string().nullable(),
  link: z.string(),
  updatedAt: z.number(),
})
export type CliTicket = z.infer<typeof CliTicket>

/** PIT-12와 옛 KRL-12 → 12. 대소문자를 가리지 않는다. 키가 아니면 undefined. */
export function parseTicketKey(s: string): number | undefined {
  const m = new RegExp(`^(?:${TICKET_KEY_PREFIX}|${OLD_TICKET_KEY_PREFIX})-([1-9]\\d*)$`, 'i').exec(s)
  const n = m ? Number(m[1]) : NaN
  return Number.isSafeInteger(n) ? n : undefined
}

/** 명령에 보이는 세션 상태. 사람이 필요한 것부터 낸다. */
export const CLI_SESSION_STATUSES = ['attention', 'working', 'idle'] as const

export const CliHost = HostSummary.pick({ id: true, name: true, isLocal: true, state: true, appVersion: true })
export type CliHost = z.infer<typeof CliHost>

/** 조회한 기기. error가 있으면 결과에서 빠졌고, truncated면 orca가 목록을 잘랐다. */
export const CliHostReport = z.object({
  id: z.string(),
  name: z.string(),
  error: z.string().optional(),
  truncated: z.boolean().optional(),
})
export type CliHostReport = z.infer<typeof CliHostReport>

export const CliWorktree = z.object({
  hostId: z.string(),
  host: z.string(),
  id: z.string(),
  repo: z.string(),
  name: z.string(),
  branch: z.string(),
  path: z.string(),
  isMain: z.boolean(),
})
export type CliWorktree = z.infer<typeof CliWorktree>

export const CliSession = z.object({
  hostId: z.string(),
  host: z.string(),
  /** 아직 이름을 받지 못한 터미널형은 null. */
  id: z.string().nullable(),
  kind: z.enum(['chat', 'terminal']),
  agent: z.string().nullable(),
  status: z.enum(CLI_SESSION_STATUSES),
  repo: z.string().nullable(),
  workspace: z.string(),
  worktreeId: z.string(),
  title: z.string().nullable(),
  updatedAt: z.number(),
})
export type CliSession = z.infer<typeof CliSession>

/** 하나를 볼 때만 마지막 답변(orca가 자른 것)을 더한다. */
export const CliSessionDetail = CliSession.extend({ lastMessage: z.string().nullable() })
export type CliSessionDetail = z.infer<typeof CliSessionDetail>

/** 명령을 부른 폴더. 서버는 다른 기기의 파일을 볼 수 없어 명령이 알아내 보낸다. */
export const CliHere = z
  .object({
    cwd: z.string().min(1),
    /** 링크를 푼 폴더. */
    real: z.string().min(1),
    /** 이 폴더를 품는 git 연결 워크트리의 맨 위(링크를 푼 경로). 없으면 빠진다. */
    linked: z.string().min(1).optional(),
  })
  .strict()
export type CliHere = z.infer<typeof CliHere>

/** 명령을 부른 쪽. me는 채팅형 에이전트가 아는 자기 세션 ID. */
export const CliSender = z.object({ me: z.string().min(1).optional(), here: CliHere }).strict()
export type CliSender = z.infer<typeof CliSender>

/** 메시지 하나. requestId가 같으면 두 번 보내지 않는다. */
export const CliSend = z
  .object({
    requestId: z.uuid(),
    body: z.string().refine((s) => s.trim() !== '', '본문이 비어 있다.'),
    host: z.string().min(1).optional(),
    from: CliSender,
  })
  .strict()
export type CliSend = z.infer<typeof CliSend>

export const CliStart = CliSend.extend({
  /** member가 있으면 그 팀원의 엔진을 쓰므로 비운다. */
  agent: z.string().min(1).optional(),
  /** 팀원으로 연다. 서버가 지시문과 모델을 적용하고 세션을 팀원에 묶는다. */
  member: z.string().min(1).optional(),
  worktreeId: z.string().min(1),
})
  .strict()
  .refine((q) => (q.agent === undefined) !== (q.member === undefined), 'agent와 member 가운데 하나만 준다.')
export type CliStart = z.infer<typeof CliStart>

/** 채팅 하나를 멈춘다. */
export const CliSessionStop = z.object({ host: z.string().min(1).optional(), from: CliSender }).strict()
export type CliSessionStop = z.infer<typeof CliSessionStop>

/** 채팅 하나를 닫는다. stop: 일하는 중이면 멈춘 것을 확인한 뒤 닫는다. */
export const CliSessionClose = CliSessionStop.extend({ stop: z.boolean() }).strict()
export type CliSessionClose = z.infer<typeof CliSessionClose>

/** 멈추거나 닫은 결과. */
export const CliSessionHalt = z.object({
  hostId: z.string(),
  host: z.string(),
  sessionId: z.string(),
  title: z.string().nullable(),
  worktreeId: z.string().nullable(),
  /**
   * stopped: 멈춘 것을 확인했다. idle: 멈출 차례가 없었다. unstopped: 정지를 보냈지만 확인하지 못했다(닫지도 않았다).
   * closed: 닫힌 것을 확인했다. already: 이미 닫혀 있었다. unclosed: 닫기를 보냈지만 확인하지 못했다.
   */
  outcome: z.enum(['stopped', 'idle', 'unstopped', 'closed', 'already', 'unclosed']),
  /** 사람의 답(승인이나 질문)을 기다리던 채팅이다. */
  waited: z.boolean(),
  /** 대기로 남은 글과 도는 백그라운드 작업의 수. 멈추면 멈춘 뒤, 닫으면 닫기 전의 수다. 모르면 null. */
  queued: z.number().nullable(),
  background: z.number().nullable(),
  /** 멈추면서 함께 끝난 백그라운드 작업의 수. 모르면 null. */
  ended: z.number().nullable(),
})
export type CliSessionHalt = z.infer<typeof CliSessionHalt>

/** 명령으로 채팅을 멈추거나 닫은 기록. done이 아니면 보냈지만 확인하지 못했다. by는 부른 쪽이다(신원 증명이 아니다). */
export const CliSessionMark = z.object({
  act: z.enum(['stop', 'close']),
  done: z.boolean(),
  by: z.string(),
  at: z.number(),
})
export type CliSessionMark = z.infer<typeof CliSessionMark>

/** 기록 한 줄. 시각은 부른 곳의 시간대로 적는다. */
export function sessionMarkLine(m: CliSessionMark): string {
  const d = new Date(m.at)
  const two = (n: number) => String(n).padStart(2, '0')
  const when = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
  return `${when} ${m.act === 'stop' ? '멈춤' : '닫음'}${m.done ? '' : '(확인 못 함)'}: ${m.by}`
}

/** 접수됐다는 뜻이다. 상대가 읽거나 답했다는 뜻은 아니다. */
export const CliSent = z.object({
  hostId: z.string(),
  host: z.string(),
  sessionId: z.string(),
  requestId: z.string(),
  delivery: z.enum(['queued', 'submitted']),
})
export type CliSent = z.infer<typeof CliSent>

/** 서버에 한 번에 물을 수 있는 대기 시간. 더 길면 명령이 나눠 묻는다. */
export const CLI_WAIT_SLICE_MS = 50_000

const asked = { hostId: z.string(), host: z.string(), requestId: z.string() }
export const CliWait = z.discriminatedUnion('status', [
  z.object({
    ...asked,
    status: z.literal('done'),
    outcome: z.enum(['success', 'failure', 'cancellation']),
    /** 다른 메시지와 같은 차례에 처리됐다. */
    shared: z.boolean(),
  }),
  z.object({
    ...asked,
    status: z.literal('timed_out'),
    stage: z.enum(['queued', 'submitted', 'turn_running']),
    /** person: 앞 차례가 승인이나 질문에서 멈췄다(둘 중 무엇인지는 모른다). */
    blockedOn: z.enum(['question', 'permission', 'person']).optional(),
  }),
  z.object({ ...asked, status: z.enum(['unproven', 'fenced', 'refused']), reason: z.string() }),
])
export type CliWait = z.infer<typeof CliWait>

export const CLI_READ_MAX = 100

/** shortened: orca가 글을 줄였다. */
const shortened = z.boolean()
export const CliEntry = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('message'), role: z.string(), text: z.string(), shortened }),
  z.object({ kind: z.literal('tool'), name: z.string(), state: z.string().nullable(), shortened }),
  z.object({ kind: z.enum(['approval', 'question']), text: z.string(), pending: z.boolean(), shortened }),
  z.object({ kind: z.literal('error'), text: z.string(), shortened }),
])
export type CliEntry = z.infer<typeof CliEntry>

/** 최근 대화. 오래된 것부터이고, limited면 빠지거나 줄인 것이 있다. */
export const CliRead = z.object({
  hostId: z.string(),
  host: z.string(),
  sessionId: z.string(),
  kind: z.enum(['chat', 'terminal']),
  entries: z.array(CliEntry),
  limited: z.boolean(),
})
export type CliRead = z.infer<typeof CliRead>

export const CLI_TERMINAL_READ_MAX = 2000

/** 한 줄 글. 제어 문자는 터미널에서 다른 키가 되므로 받지 않는다. */
export const oneLine = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^\P{Cc}*$/u, '줄바꿈이나 제어 문자가 있다.')

export const CliTerminal = z.object({
  hostId: z.string(),
  host: z.string(),
  id: z.string(),
  worktreeId: z.string(),
  repo: z.string().nullable(),
  workspace: z.string().nullable(),
  title: z.string().nullable(),
  /** pitter terminal create로 만들었다. 이런 터미널에만 입력하고 닫을 수 있다. */
  made: z.boolean(),
  /** 에이전트가 도는가. 확인하지 못했으면 null. */
  agent: z.boolean().nullable(),
})
export type CliTerminal = z.infer<typeof CliTerminal>

/** retry: 같은 요청 ID로 다시 부른다. 이미 만든 터미널이 있으면 새로 만들지 않는다. */
export const CliTerminalCreate = z
  .object({
    requestId: z.uuid(),
    retry: z.boolean(),
    worktreeId: z.string().min(1),
    title: oneLine(200).optional(),
    command: oneLine(10_000).optional(),
    host: z.string().min(1).optional(),
  })
  .strict()
export type CliTerminalCreate = z.infer<typeof CliTerminalCreate>

export const CliTerminalMade = z.object({
  hostId: z.string(),
  host: z.string(),
  id: z.string(),
  requestId: z.string(),
})
export type CliTerminalMade = z.infer<typeof CliTerminalMade>

/** 글과 Enter, 또는 Ctrl+C 하나. */
export const CliTerminalSend = z
  .object({
    text: oneLine(10_000).optional(),
    enter: z.boolean(),
    interrupt: z.boolean(),
    host: z.string().min(1).optional(),
  })
  .strict()
  .refine((s) => (s.interrupt ? !s.enter && s.text === undefined : s.enter || s.text !== undefined), {
    message: '글이나 Enter, 또는 Ctrl+C 하나가 필요하다.',
  })
export type CliTerminalSend = z.infer<typeof CliTerminalSend>

/** limited: 빠진 줄이 있다. screenUnavailable: 화면을 물었는데 읽지 못해 쌓인 출력을 냈다. */
export const CliTerminalRead = z.object({
  hostId: z.string(),
  host: z.string(),
  id: z.string(),
  lines: z.array(z.string()),
  limited: z.boolean(),
  screenUnavailable: z.boolean(),
})
export type CliTerminalRead = z.infer<typeof CliTerminalRead>

/** stopped: 안의 프로그램까지 끝난 것을 orca가 확인했다. */
export const CliTerminalClosed = z.object({
  hostId: z.string(),
  host: z.string(),
  id: z.string(),
  stopped: z.boolean(),
})
export type CliTerminalClosed = z.infer<typeof CliTerminalClosed>
