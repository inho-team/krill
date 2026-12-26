import * as z from 'zod'
import { HostSummary } from './hosts.js'
import { OLD_TICKET_KEY_PREFIX, TICKET_KEY_PREFIX, TICKET_STATUSES, TicketInput } from './ticket.js'

/** Connection info for the CLI, which the server writes to cli.json in the data folder. Created anew every time the app starts. */
export const CliConnection = z.object({ v: z.literal(1), url: z.url(), token: z.string().min(1) })
export type CliConnection = z.infer<typeof CliConnection>

/** Another device registered to use the pitter command. With everywhere, it can also start agents and use terminals on other devices. */
export const CliDevice = z.object({
  hostId: z.string(),
  createdAt: z.number(),
  lastUsedAt: z.number().nullable(),
  everywhere: z.boolean(),
})
export type CliDevice = z.infer<typeof CliDevice>

/** Install commands to run on another device. The code works only once, until expiresAt. */
export const CliInstall = z.object({ code: z.string(), expiresAt: z.number(), mac: z.string(), windows: z.string() })
export type CliInstall = z.infer<typeof CliInstall>

/** Files to put on another device. Names are relative paths separated by '/', and version is determined by the contents. */
export const CliBundle = z.object({
  version: z.string().regex(/^[0-9a-f]{16}$/),
  files: z.record(z.string(), z.string()),
})
export type CliBundle = z.infer<typeof CliBundle>

export const CliClaimed = z.object({ token: z.string().min(1), hostId: z.string().min(1) })
export type CliClaimed = z.infer<typeof CliClaimed>

/** Response header with the version of the command bundle given to another device. */
export const CLI_VERSION_HEADER = 'x-pitter-cli'
/** Header read by commands installed before the rename. Sent along so that they can tell a new version exists. */
export const OLD_CLI_VERSION_HEADER = 'x-krill-cli'

/** Values accepted when creating from the CLI. Length limits match the screen (TicketInput). */
export const CliTicketCreate = TicketInput.pick({ title: true, body: true }).strict()
export type CliTicketCreate = z.infer<typeof CliTicketCreate>

/** The CLI can only change the status and the link. */
export const CliTicketUpdate = TicketInput.pick({ status: true, link: true })
  .strict()
  .refine((p) => p.status !== undefined || p.link !== undefined, 'A status or a link is required.')
export type CliTicketUpdate = z.infer<typeof CliTicketUpdate>

/** A ticket as shown in the CLI. The assignee is given as the member's name. */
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

/** PIT-12 and the old KRL-12 → 12. Case-insensitive. undefined if it is not a key. */
export function parseTicketKey(s: string): number | undefined {
  const m = new RegExp(`^(?:${TICKET_KEY_PREFIX}|${OLD_TICKET_KEY_PREFIX})-([1-9]\\d*)$`, 'i').exec(s)
  const n = m ? Number(m[1]) : NaN
  return Number.isSafeInteger(n) ? n : undefined
}

/** Session statuses shown in the CLI. Those that need a person come first. */
export const CLI_SESSION_STATUSES = ['attention', 'working', 'idle'] as const

export const CliHost = HostSummary.pick({ id: true, name: true, isLocal: true, state: true, appVersion: true })
export type CliHost = z.infer<typeof CliHost>

/** A device that was queried. With error it is missing from the results, and with truncated orca cut the list. */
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
  /** null for terminal sessions that have no name yet. */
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

/** Adds the last answer (as cut by orca) only when viewing a single session. */
export const CliSessionDetail = CliSession.extend({ lastMessage: z.string().nullable() })
export type CliSessionDetail = z.infer<typeof CliSessionDetail>

/** The folder the command was called from. The server cannot see files on other devices, so the command finds this out and sends it. */
export const CliHere = z
  .object({
    cwd: z.string().min(1),
    /** The folder with links resolved. */
    real: z.string().min(1),
    /** Top of the git linked worktree that contains this folder (path with links resolved). Left out if there is none. */
    linked: z.string().min(1).optional(),
  })
  .strict()
export type CliHere = z.infer<typeof CliHere>

/** The caller of the command. me is the agent's own session ID, which chat agents know. */
export const CliSender = z.object({ me: z.string().min(1).optional(), here: CliHere }).strict()
export type CliSender = z.infer<typeof CliSender>

/** One message. The same requestId is not sent twice. */
export const CliSend = z
  .object({
    requestId: z.uuid(),
    body: z.string().refine((s) => s.trim() !== '', 'The body is empty.'),
    host: z.string().min(1).optional(),
    from: CliSender,
  })
  .strict()
export type CliSend = z.infer<typeof CliSend>

export const CliStart = CliSend.extend({
  /** Left empty when member is given, since that member's engine is used. */
  agent: z.string().min(1).optional(),
  /** Opens it as a member. The server applies the instructions and model and binds the session to the member. */
  member: z.string().min(1).optional(),
  worktreeId: z.string().min(1),
})
  .strict()
  .refine((q) => (q.agent === undefined) !== (q.member === undefined), 'Give either agent or member, not both.')
export type CliStart = z.infer<typeof CliStart>

/** Stops one chat. */
export const CliSessionStop = z.object({ host: z.string().min(1).optional(), from: CliSender }).strict()
export type CliSessionStop = z.infer<typeof CliSessionStop>

/** Closes one chat. stop: if it is working, closes it after confirming that it stopped. */
export const CliSessionClose = CliSessionStop.extend({ stop: z.boolean() }).strict()
export type CliSessionClose = z.infer<typeof CliSessionClose>

/** Result of stopping or closing. */
export const CliSessionHalt = z.object({
  hostId: z.string(),
  host: z.string(),
  sessionId: z.string(),
  title: z.string().nullable(),
  worktreeId: z.string().nullable(),
  /**
   * stopped: confirmed that it stopped. idle: there was no turn to stop. unstopped: the stop was sent but not confirmed (and it was not closed).
   * closed: confirmed that it closed. already: it was already closed. unclosed: the close was sent but not confirmed.
   */
  outcome: z.enum(['stopped', 'idle', 'unstopped', 'closed', 'already', 'unclosed']),
  /** The chat was waiting for a person's answer (an approval or a question). */
  waited: z.boolean(),
  /** Number of queued texts and running background jobs. Counted after the stop when stopping, and before the close when closing. null if unknown. */
  queued: z.number().nullable(),
  background: z.number().nullable(),
  /** Number of background jobs that ended with the stop. null if unknown. */
  ended: z.number().nullable(),
})
export type CliSessionHalt = z.infer<typeof CliSessionHalt>

/** Record of stopping or closing a chat from the CLI. If not done, it was sent but not confirmed. by is the caller (not proof of identity). */
export const CliSessionMark = z.object({
  act: z.enum(['stop', 'close']),
  done: z.boolean(),
  by: z.string(),
  at: z.number(),
})
export type CliSessionMark = z.infer<typeof CliSessionMark>

/** One line of the record. The time is written in the caller's time zone. */
export function sessionMarkLine(m: CliSessionMark): string {
  const d = new Date(m.at)
  const two = (n: number) => String(n).padStart(2, '0')
  const when = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
  return `${when} ${m.act === 'stop' ? 'Stopped' : 'Closed'}${m.done ? '' : ' (not confirmed)'}: ${m.by}`
}

/** It means the message was accepted, not that the other side read or answered it. */
export const CliSent = z.object({
  hostId: z.string(),
  host: z.string(),
  sessionId: z.string(),
  requestId: z.string(),
  delivery: z.enum(['queued', 'submitted']),
})
export type CliSent = z.infer<typeof CliSent>

/** Longest wait that can be asked of the server at once. For longer waits the command asks several times. */
export const CLI_WAIT_SLICE_MS = 50_000

const asked = { hostId: z.string(), host: z.string(), requestId: z.string() }
export const CliWait = z.discriminatedUnion('status', [
  z.object({
    ...asked,
    status: z.literal('done'),
    outcome: z.enum(['success', 'failure', 'cancellation']),
    /** Handled in the same turn as another message. */
    shared: z.boolean(),
  }),
  z.object({
    ...asked,
    status: z.literal('timed_out'),
    stage: z.enum(['queued', 'submitted', 'turn_running']),
    /** person: the previous turn stopped at an approval or a question (which of the two is unknown). */
    blockedOn: z.enum(['question', 'permission', 'person']).optional(),
  }),
  z.object({ ...asked, status: z.enum(['unproven', 'fenced', 'refused']), reason: z.string() }),
])
export type CliWait = z.infer<typeof CliWait>

export const CLI_READ_MAX = 100

/** shortened: orca shortened the text. */
const shortened = z.boolean()
export const CliEntry = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('message'), role: z.string(), text: z.string(), shortened }),
  z.object({ kind: z.literal('tool'), name: z.string(), state: z.string().nullable(), shortened }),
  z.object({ kind: z.enum(['approval', 'question']), text: z.string(), pending: z.boolean(), shortened }),
  z.object({ kind: z.literal('error'), text: z.string(), shortened }),
])
export type CliEntry = z.infer<typeof CliEntry>

/** Recent conversation, oldest first. With limited, something is missing or shortened. */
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

/** One line of text. Control characters are rejected because they become other keys in a terminal. */
export const oneLine = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^\P{Cc}*$/u, 'Contains a line break or a control character.')

export const CliTerminal = z.object({
  hostId: z.string(),
  host: z.string(),
  id: z.string(),
  worktreeId: z.string(),
  repo: z.string().nullable(),
  workspace: z.string().nullable(),
  title: z.string().nullable(),
  /** Created with pitter terminal create. Only such terminals can be typed into and closed. */
  made: z.boolean(),
  /** Whether an agent is running. null if it could not be checked. */
  agent: z.boolean().nullable(),
})
export type CliTerminal = z.infer<typeof CliTerminal>

/** retry: call again with the same request ID. If the terminal was already created, no new one is made. */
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

/** Text with Enter, or a single Ctrl+C. */
export const CliTerminalSend = z
  .object({
    text: oneLine(10_000).optional(),
    enter: z.boolean(),
    interrupt: z.boolean(),
    host: z.string().min(1).optional(),
  })
  .strict()
  .refine((s) => (s.interrupt ? !s.enter && s.text === undefined : s.enter || s.text !== undefined), {
    message: 'Text, Enter or a single Ctrl+C is required.',
  })
export type CliTerminalSend = z.infer<typeof CliTerminalSend>

/** limited: lines are missing. screenUnavailable: the screen was requested but could not be read, so the accumulated output is given. */
export const CliTerminalRead = z.object({
  hostId: z.string(),
  host: z.string(),
  id: z.string(),
  lines: z.array(z.string()),
  limited: z.boolean(),
  screenUnavailable: z.boolean(),
})
export type CliTerminalRead = z.infer<typeof CliTerminalRead>

/** stopped: orca confirmed that the program inside ended too. */
export const CliTerminalClosed = z.object({
  hostId: z.string(),
  host: z.string(),
  id: z.string(),
  stopped: z.boolean(),
})
export type CliTerminalClosed = z.infer<typeof CliTerminalClosed>
