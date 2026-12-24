import * as z from 'zod'
import { OrcaRpcError, transportError } from './errors.js'
import { expectShape } from './expect-shape.js'
import { orca } from './orca-runtime.js'
import { callOrcaRaw, resultOf, type OrcaConnection } from './rpc.js'

// pitter terminal 명령이 쓰는 터미널 호출. 화면용 터미널 호출은 listing.ts에 있다.

/** 무엇을 바꾸는 호출의 제한. */
const CHANGE_MS = 30_000

/** unknown: orca가 실행 중인 프로그램을 알아내지 못했다. 에이전트가 없다는 뜻이 아니다. */
export type TerminalOccupant = 'agent' | 'none' | 'unknown'

export type TerminalOutput = {
  lines: string[]
  /** 빠진 줄이 있다. */
  limited: boolean
  /** 화면을 물었는데 읽지 못해 쌓인 출력을 냈다. */
  screenUnavailable: boolean
}

export type TerminalKeys = { text?: string; enter: boolean } | { interrupt: true }

const CreateShape = z.object({ terminal: z.object({ handle: z.string().min(1) }) })
const ReadShape = z.object({
  terminal: z.object({
    tail: z.array(z.string()),
    truncated: z.boolean(),
    limited: z.boolean().optional(),
    source: z.string().optional(),
  }),
})
const SendShape = z.object({ send: z.object({ accepted: z.boolean(), refusedReason: z.string().optional() }) })
const StatusShape = z.object({ agentStatus: z.object({ isRunningAgent: z.boolean() }) })
const ProcessShape = z.object({
  process: z.object({
    foregroundProcess: z.string().nullish(),
    /** 프로세스 표를 실제로 읽었으면 live. 이때 processName에는 에이전트만 나온다. */
    foregroundProcessEvidence: z
      .object({ verdict: z.string(), processName: z.string().nullish(), reason: z.string().optional() })
      .optional(),
  }),
})
const CloseShape = z.object({ close: z.object({ ptyStopVerdict: z.string().optional() }) })

/** 무엇을 바꾸는 호출. 닿았는지 모르는 전송 오류는 SendOutcomeUnknown이다. */
async function change<T>(conn: OrcaConnection, method: string, params: unknown, schema: z.ZodType<T>): Promise<T> {
  const r = await callOrcaRaw(conn, method, params, { timeoutMs: CHANGE_MS }).catch((e: unknown) => {
    throw transportError(method, e)
  })
  return expectShape(method, resultOf(method, r), schema)
}

/**
 * 터미널을 만든다. orca는 진행 중인 같은 요청만 합치므로, 다시 부를 때는 adopt로 이미 만든 살아 있는 터미널을 찾게 한다.
 * 그 터미널이 이미 닫혔으면 새로 만든다.
 */
export async function createTerminalOnce(
  conn: OrcaConnection,
  a: { worktreeId: string; title?: string; command?: string; requestId: string; adopt: boolean },
): Promise<{ handle: string }> {
  const params = {
    worktree: `id:${a.worktreeId}`,
    clientMutationId: a.requestId,
    ...(a.title ? { title: a.title } : {}),
    ...(a.command ? { command: a.command } : {}),
    ...(a.adopt ? { reconcileExisting: true } : {}),
  }
  return { handle: (await change(conn, 'terminal.create', params, CreateShape)).terminal.handle }
}

/** 최근 출력이나 지금 화면. 끝난 터미널을 읽으면 orca가 다시 시작할 수 있으므로 살아 있는 것에만 쓴다. */
export async function readTerminal(
  conn: OrcaConnection,
  a: { handle: string; limit: number; screen: boolean },
): Promise<TerminalOutput> {
  const params = { terminal: a.handle, limit: a.limit, ...(a.screen ? { screen: true } : {}) }
  const { terminal: t } = expectShape(
    'terminal.read',
    resultOf('terminal.read', await callOrcaRaw(conn, 'terminal.read', params)),
    ReadShape,
  )
  return {
    lines: t.tail,
    limited: t.truncated || t.limited === true,
    screenUnavailable: t.source === 'screen-unavailable',
  }
}

/** 셸 입력. orca가 중복을 막지 않으므로 다시 부르지 않는다. 거절되면 OrcaRpcError. */
export async function sendToTerminal(conn: OrcaConnection, handle: string, keys: TerminalKeys): Promise<void> {
  const { send } = await change(conn, 'terminal.send', { terminal: handle, ...keys }, SendShape)
  if (!send.accepted)
    throw new OrcaRpcError('terminal.send', 'input_rejected', send.refusedReason ?? '터미널이 입력을 받지 않았다.')
}

/** Windows의 orca는 프로세스 표 근거를 주지 않는다. 대신 이름을 그때그때 새로 확인한다. */
const NO_EVIDENCE_ON_WINDOWS = 'windows_ssh_foreground_unavailable'
const OCCUPANT_TRIES = 3

/**
 * 터미널에서 에이전트가 도는가. agentStatus는 프로그램을 알아내지 못해도 '없음'으로 답하고 막 켠 에이전트를 잠깐
 * 놓치므로, inspectProcess의 근거를 함께 본다. 기기가 바쁘면 근거를 잠깐 못 읽을 수 있어 몇 번 다시 본다.
 */
export async function terminalOccupant(
  conn: OrcaConnection,
  handle: string,
  retryMs = 500,
  statusMs = 2000,
): Promise<TerminalOccupant> {
  for (let i = 1; ; i++) {
    const found = await occupantNow(conn, handle, statusMs)
    if (found !== 'unknown' || i === OCCUPANT_TRIES) return found
    await new Promise((r) => setTimeout(r, retryMs))
  }
}

async function occupantNow(conn: OrcaConnection, handle: string, statusMs: number): Promise<TerminalOccupant> {
  const ask = async <T>(method: string, schema: z.ZodType<T>) =>
    expectShape(method, resultOf(method, await callOrcaRaw(conn, method, { terminal: handle })), schema)
  const status = ask('terminal.agentStatus', StatusShape).then((r) => r.agentStatus.isRunningAgent)
  // 아래에서 기다리지 않고 끝나도 처리되지 않은 오류가 되지 않게 한다.
  status.catch(() => undefined)
  const { process } = await ask('terminal.inspectProcess', ProcessShape)
  const evidence = process.foregroundProcessEvidence
  if (evidence?.verdict === 'live') {
    if (evidence.processName) return 'agent'
    // 제목으로 아는 에이전트는 바로 답이 온다. node가 돌면 orca가 6.5초쯤 다시 보는데, 그 답은 위의 근거와 같다.
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<false>((r) => (timer = setTimeout(() => r(false), statusMs)))
    try {
      return (await Promise.race([status, late])) ? 'agent' : 'none'
    } finally {
      clearTimeout(timer)
    }
  }
  if (await status) return 'agent'
  // 근거를 못 읽었으면 이름은 옛값일 수 있다(sleep이 도는데 zsh로 답하는 것을 봤다).
  if (evidence?.reason !== NO_EVIDENCE_ON_WINDOWS || !process.foregroundProcess) return 'unknown'
  return orca.recognizeAgentProcess(process.foregroundProcess) ? 'agent' : 'none'
}

/** 닫는다. 안의 프로그램까지 끝난 것을 orca가 확인했으면 true. */
export async function closeTerminalChecked(conn: OrcaConnection, handle: string): Promise<boolean> {
  const { close } = await change(conn, 'terminal.close', { terminal: handle }, CloseShape)
  return close.ptyStopVerdict === undefined
}
