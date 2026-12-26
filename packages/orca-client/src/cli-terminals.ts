import * as z from 'zod'
import { OrcaRpcError, transportError } from './errors.js'
import { expectShape } from './expect-shape.js'
import { orca } from './orca-runtime.js'
import { callOrcaRaw, resultOf, type OrcaConnection } from './rpc.js'

// Terminal calls used by the pitter terminal command. Terminal calls for the screen are in listing.ts.

/** Limit for calls that change something. */
const CHANGE_MS = 30_000

/** unknown: orca could not find out which program is running. It does not mean there is no agent. */
export type TerminalOccupant = 'agent' | 'none' | 'unknown'

export type TerminalOutput = {
  lines: string[]
  /** Some lines are missing. */
  limited: boolean
  /** The screen was requested but could not be read, so the accumulated output was returned. */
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
    /** live if the process table was actually read. In that case processName only shows agents. */
    foregroundProcessEvidence: z
      .object({ verdict: z.string(), processName: z.string().nullish(), reason: z.string().optional() })
      .optional(),
  }),
})
const CloseShape = z.object({ close: z.object({ ptyStopVerdict: z.string().optional() }) })

/** A call that changes something. A transport error where delivery is unknown becomes SendOutcomeUnknown. */
async function change<T>(conn: OrcaConnection, method: string, params: unknown, schema: z.ZodType<T>): Promise<T> {
  const r = await callOrcaRaw(conn, method, params, { timeoutMs: CHANGE_MS }).catch((e: unknown) => {
    throw transportError(method, e)
  })
  return expectShape(method, resultOf(method, r), schema)
}

/**
 * Creates a terminal. orca only merges identical requests in progress, so when calling again, use adopt to find the live terminal already created.
 * If that terminal is already closed, a new one is created.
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

/** Recent output or the current screen. orca may restart a finished terminal when it is read, so use this only on live ones. */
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

/** Shell input. orca does not prevent duplicates, so it is not called again. OrcaRpcError if refused. */
export async function sendToTerminal(conn: OrcaConnection, handle: string, keys: TerminalKeys): Promise<void> {
  const { send } = await change(conn, 'terminal.send', { terminal: handle, ...keys }, SendShape)
  if (!send.accepted)
    throw new OrcaRpcError(
      'terminal.send',
      'input_rejected',
      send.refusedReason ?? 'The terminal did not accept the input.',
    )
}

/** orca on Windows gives no process table evidence. Instead it checks the name anew each time. */
const NO_EVIDENCE_ON_WINDOWS = 'windows_ssh_foreground_unavailable'
const OCCUPANT_TRIES = 3

/**
 * Whether an agent is running in the terminal. agentStatus answers 'none' even when it cannot identify the program and briefly misses
 * an agent that was just started, so the evidence from inspectProcess is checked too. A busy device may fail to read it for a moment, so it retries a few times.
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
  // Keeps this from becoming an unhandled rejection if we finish below without waiting for it.
  status.catch(() => undefined)
  const { process } = await ask('terminal.inspectProcess', ProcessShape)
  const evidence = process.foregroundProcessEvidence
  if (evidence?.verdict === 'live') {
    if (evidence.processName) return 'agent'
    // Agents known by title are answered right away. If node is running, orca rechecks for about 6.5 seconds, and that answer equals the evidence above.
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<false>((r) => (timer = setTimeout(() => r(false), statusMs)))
    try {
      return (await Promise.race([status, late])) ? 'agent' : 'none'
    } finally {
      clearTimeout(timer)
    }
  }
  if (await status) return 'agent'
  // If the evidence could not be read, the name may be stale (seen answering zsh while sleep was running).
  if (evidence?.reason !== NO_EVIDENCE_ON_WINDOWS || !process.foregroundProcess) return 'unknown'
  return orca.recognizeAgentProcess(process.foregroundProcess) ? 'agent' : 'none'
}

/** Closes it. true if orca confirmed that the programs inside have ended too. */
export async function closeTerminalChecked(conn: OrcaConnection, handle: string): Promise<boolean> {
  const { close } = await change(conn, 'terminal.close', { terminal: handle }, CloseShape)
  return close.ptyStopVerdict === undefined
}
