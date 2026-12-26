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

/** 연결의 요청이 실패한 까닭. 틀린 칸은 서버가 알려 준 글을 그대로 보인다. */
export function connectionProblem(t: Translate, e: unknown): string {
  if (!(e instanceof RequestFailed)) throw e
  if (e.reason !== 'refused')
    // 연결을 모르는 옛 서버는 이 주소에 다른 답을 준다.
    return t(e.status === 404 || e.status === 200 ? 'ssh.unsupported' : 'knowledge.error.offline')
  const key = BY_CODE[e.code ?? 'internal']
  return key ? t(key) : (e.detail ?? t('knowledge.error.internal'))
}

export const addressOf = (c: Connection) => `${c.user}@${c.host}${c.port === 22 ? '' : `:${c.port}`}`

export type ConnectionRow = { connection: Connection; terminals: ConnectionTerminal[] }

/** 그룹별 목록. 이름 순서이고, 그룹이 없는 것은 마지막에 둔다. */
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

/** 빠른 이동에서 찾을 서버. */
export const connectionJumps = (list: Connection[]): JumpItem[] =>
  list.map((c) => ({
    id: `server/${c.id}`,
    group: 'servers',
    title: c.name,
    detail: addressOf(c),
    ...(c.group ? { keywords: c.group } : {}),
    to: { kind: 'server', id: c.id },
  }))

/** 붙는 중에 화면이 보일 것. */
export type OpenStep =
  | { kind: 'working' }
  /** 관리 잠금을 풀어야 이어진다. */
  | { kind: 'locked' }
  | { kind: 'host_key'; question: HostKeyQuestion }
  | { kind: 'prompt'; prompt: ConnectionPrompt }
  | { kind: 'failed'; connectionId: string; failure: ConnectionFailure }
  /** 컴퓨터에 닿지 못했거나 컴퓨터가 요청을 거절했다. */
  | { kind: 'problem'; error: RequestFailed; expired: boolean }
  | { kind: 'opened'; terminal: ConnectionTerminal }
  /** 파일을 볼 수 있다. home은 처음 보일 폴더다. */
  | { kind: 'files'; home: string }
  | { kind: 'canceled' }

/** 처음 그릴 크기. 터미널 화면이 붙으면 그 화면의 크기로 바뀐다. */
const SIZE = { cols: 80, rows: 24 }

/** 서버 하나에 붙어 셸이나 파일을 여는 일. 묻는 말이 끝날 때까지 컴퓨터와 여러 번 주고받는다. */
export class ServerOpening {
  step: OpenStep = { kind: 'working' }
  private readonly listeners = new Set<() => void>()
  /** 잠금을 푼 뒤에 다시 할 일. */
  private pending: () => Promise<ConnectionResult> = () => this.open()
  /** 화면이 닫혔다. */
  private left = false
  /** 잠금 때문에 목록에 없던 터미널이 이미 열려 있을 수 있다. */
  private hidden = false

  constructor(
    private readonly api: Connections,
    private readonly id: string,
    private readonly unlock: Unlock,
    /** 열린 터미널이 있어도 새로 연다. */
    private readonly fresh = false,
    /** 셸 대신 파일을 연다. */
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

  /** 떠 있는 물음에 답한다. null이면 그만둔다. */
  answer(answers: string[] | null): Promise<void> {
    if (this.step.kind !== 'prompt') return Promise.resolve()
    const { attempt } = this.step.prompt
    return this.run(() => this.api.answer({ attempt, answers }, this.unlock.token()), true)
  }

  /** 보인 호스트 키를 받아들이고 다시 연다. */
  trust(): Promise<void> {
    if (this.step.kind !== 'host_key') return Promise.resolve()
    const { connectionId, seen } = this.step.question
    return this.run(async () => {
      await this.api.trust(connectionId, seen, this.unlock.token())
      return this.open()
    })
  }

  /** 화면을 닫는다. 컴퓨터가 답을 기다리고 있으면 그만둔다고 알린다. */
  leave(): void {
    this.left = true
    if (this.step.kind === 'prompt') this.giveUp(this.step.prompt.attempt)
  }

  private giveUp(attempt: string): void {
    // 알리지 못해도 컴퓨터가 시간이 지나면 그만둔다.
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
    // 닫은 뒤에 온 물음에는 답할 화면이 없다. 그 뒤에 열린 셸은 목록에 보인다.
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
