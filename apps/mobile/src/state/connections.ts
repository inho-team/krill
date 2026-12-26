import type {
  Connection,
  ConnectionFailure,
  ConnectionPrompt,
  ConnectionResult,
  ConnectionsSnapshot,
  ConnectionTerminal,
  HostKeyQuestion,
} from '@pitter/protocol'
import { RequestFailed } from '../connection/api'
import type { Connections } from '../connection/connections'
import type { TextKey, Translate } from '../i18n/text'
import type { Unlock } from './admin'
import type { JumpItem } from './jump'

const BY_CODE: Partial<Record<string, TextKey>> = {
  not_found: 'ssh.notFound',
  locked: 'knowledge.error.locked',
  internal: 'knowledge.error.internal',
}

/** Why a connection request failed. For an invalid field, the server's text is shown as is. */
export function connectionProblem(t: Translate, e: unknown): string {
  if (!(e instanceof RequestFailed)) throw e
  if (e.reason !== 'refused')
    // Old servers that do not know connections give a different reply at this address.
    return t(e.status === 404 || e.status === 200 ? 'ssh.unsupported' : 'knowledge.error.offline')
  const key = BY_CODE[e.code ?? 'internal']
  return key ? t(key) : (e.detail ?? t('knowledge.error.internal'))
}

export const addressOf = (c: Connection) => `${c.user}@${c.host}${c.port === 22 ? '' : `:${c.port}`}`

export type ConnectionRow = { connection: Connection; terminals: ConnectionTerminal[] }

/** Lists by group. Sorted by name, with ungrouped ones last. */
export function connectionGroups(s: ConnectionsSnapshot): { group: string; rows: ConnectionRow[] }[] {
  const groups = new Map<string, ConnectionRow[]>()
  for (const connection of [...s.connections].sort((a, b) => a.name.localeCompare(b.name))) {
    const group = connection.group ?? ''
    const terminals = s.terminals.filter((x) => x.connectionId === connection.id)
    groups.set(group, [...(groups.get(group) ?? []), { connection, terminals }])
  }
  return [...groups]
    .map(([group, rows]) => ({ group, rows }))
    .sort((a, b) => (a.group === '' ? 1 : b.group === '' ? -1 : a.group.localeCompare(b.group)))
}

/** Servers to find in quick jump. */
export const connectionJumps = (list: Connection[]): JumpItem[] =>
  list.map((c) => ({
    id: `server/${c.id}`,
    group: 'servers',
    title: c.name,
    detail: addressOf(c),
    ...(c.group ? { keywords: c.group } : {}),
    to: { kind: 'server', id: c.id },
  }))

/** What the screen shows while connecting. */
export type OpenStep =
  | { kind: 'working' }
  /** Continues only after the admin lock is opened. */
  | { kind: 'locked' }
  | { kind: 'host_key'; question: HostKeyQuestion }
  | { kind: 'prompt'; prompt: ConnectionPrompt }
  | { kind: 'failed'; connectionId: string; failure: ConnectionFailure }
  /** The computer was out of reach, or it refused the request. */
  | { kind: 'problem'; error: RequestFailed; expired: boolean }
  | { kind: 'opened'; terminal: ConnectionTerminal }
  /** Files can be viewed. home is the first folder to show. */
  | { kind: 'files'; home: string }
  | { kind: 'canceled' }

/** The size for the first draw. When a terminal screen attaches, it changes to that screen's size. */
const SIZE = { cols: 80, rows: 24 }

/** Connects to one server to open a shell or files. It goes back and forth with the computer until all prompts are answered. */
export class ServerOpening {
  step: OpenStep = { kind: 'working' }
  private readonly listeners = new Set<() => void>()
  /** What to do again after unlocking. */
  private pending: () => Promise<ConnectionResult> = () => this.open()
  /** The screen was closed. */
  private left = false
  /** A terminal missing from the list because of the lock may already be open. */
  private hidden = false

  constructor(
    private readonly api: Connections,
    private readonly id: string,
    private readonly unlock: Unlock,
    /** Opens a new one even if a terminal is open. */
    private readonly fresh = false,
    /** Opens files instead of a shell. */
    private readonly openFiles?: (id: string) => Promise<ConnectionResult>,
  ) {}

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  start(): Promise<void> {
    return this.run(() => this.open())
  }

  unlocked(): Promise<void> {
    return this.run(this.pending)
  }

  /** Answers the prompt on screen. null cancels. */
  answer(answers: string[] | null): Promise<void> {
    if (this.step.kind !== 'prompt') return Promise.resolve()
    const { attempt } = this.step.prompt
    return this.run(() => this.api.answer({ attempt, answers }, this.unlock.token()), true)
  }

  /** Accepts the host key shown and opens again. */
  trust(): Promise<void> {
    if (this.step.kind !== 'host_key') return Promise.resolve()
    const { connectionId, seen } = this.step.question
    return this.run(async () => {
      await this.api.trust(connectionId, seen, this.unlock.token())
      return this.open()
    })
  }

  /** Closes the screen. If the computer is waiting for an answer, tells it we gave up. */
  leave(): void {
    this.left = true
    if (this.step.kind === 'prompt') this.giveUp(this.step.prompt.attempt)
  }

  private giveUp(attempt: string): void {
    // Even if it cannot be told, the computer gives up after a while.
    this.api.answer({ attempt, answers: null }).catch(() => undefined)
  }

  private async open(): Promise<ConnectionResult> {
    if (this.openFiles) return this.openFiles(this.id)
    const token = this.unlock.token()
    if (this.hidden && token && !this.fresh) {
      const { terminals } = await this.api.snapshot(token)
      const terminal = terminals.filter((x) => x.connectionId === this.id).pop()
      if (terminal) return { state: 'opened', terminal }
    }
    return this.api.open(this.id, SIZE, token)
  }

  private async run(work: () => Promise<ConnectionResult>, answering = false): Promise<void> {
    if (this.left) return
    this.pending = work
    this.show({ kind: 'working' })
    try {
      this.take(await work())
    } catch (e) {
      if (!(e instanceof RequestFailed)) throw e
      if (e.code === 'locked') {
        this.unlock.clear()
        this.hidden = true
        this.show({ kind: 'locked' })
      } else this.show({ kind: 'problem', error: e, expired: answering && e.code === 'not_found' })
    }
  }

  private take(r: ConnectionResult): void {
    // No screen can answer a prompt that arrives after closing. A shell opened after that shows in the list.
    if (this.left) return r.state === 'prompt' ? this.giveUp(r.prompt.attempt) : undefined
    if (r.state === 'opened') this.show({ kind: 'opened', terminal: r.terminal })
    else if (r.state === 'files') this.show({ kind: 'files', home: r.home })
    else if (r.state === 'prompt') this.show({ kind: 'prompt', prompt: r.prompt })
    else if (r.state === 'host_key') this.show({ kind: 'host_key', question: r.question })
    else if (r.state === 'failed') this.show({ kind: 'failed', connectionId: r.connectionId, failure: r.failure })
    else this.show({ kind: 'canceled' })
  }

  private show(step: OpenStep): void {
    this.step = step
    for (const fn of this.listeners) fn()
  }
}
