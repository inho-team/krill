import { realpath } from 'node:fs'
import { isAbsolute, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { OrcaRpcError, UnexpectedOrcaResponse, type OpenAgent } from '@krill/orca-client'
import {
  CLI_SESSION_STATUSES,
  type CliHost,
  type CliHostReport,
  type CliSession,
  type CliSessionDetail,
  type CliWorktree,
  type HostSummary,
} from '@krill/protocol'
import type { HostsService } from './hosts-service.js'

/** 조회할 수 없다. 문구를 명령이 그대로 보여 준다. */
export class LookupError extends Error {
  constructor(
    readonly status: 400 | 404 | 502,
    message: string,
  ) {
    super(message)
  }
}

/** 기기 하나가 제한 시간 안에 답하지 않았다. */
class Timeout extends Error {}

// 명령의 제한(10초)보다 짧게 잡아, 한 기기가 멈춰도 나머지 결과를 낸다.
const HOST_TIMEOUT_MS = 7000

const realpathNative = promisify(realpath.native)
/** 링크를 푼 경로. 없는 경로면 받은 그대로. */
const real = (path: string) => realpathNative(path).catch(() => path)

function contains(parent: string, child: string): boolean {
  const r = relative(parent, child)
  return r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r)
}

const order = (s: CliSession) => CLI_SESSION_STATUSES.indexOf(s.status)

/** krill 명령의 조회. 여러 기기를 함께 읽고, 읽지 못한 기기를 결과와 같이 알린다. */
export class CliLookup {
  constructor(
    private readonly service: HostsService,
    private readonly log: (line: string) => void,
    private readonly timeoutMs = HOST_TIMEOUT_MS,
  ) {}

  hosts(): CliHost[] {
    return this.service.summaries().map((h) => ({
      id: h.id,
      name: h.name,
      isLocal: h.isLocal,
      state: h.state,
      ...(h.appVersion === undefined ? {} : { appVersion: h.appVersion }),
    }))
  }

  async worktrees(q: {
    host?: string | undefined
    repo?: string | undefined
  }): Promise<{ hosts: CliHostReport[]; worktrees: CliWorktree[] }> {
    const { hosts, rows } = await this.readAll(this.pick(q.host), (h) => this.worktreesOf(h))
    return {
      hosts,
      worktrees: rows
        .filter((r) => !r.hidden && (q.repo === undefined || r.repoId === q.repo || r.worktree.repo === q.repo))
        .map((r) => r.worktree),
    }
  }

  /** 이 컴퓨터에서 path를 품는 가장 깊은 워크트리. */
  async current(path: string): Promise<CliWorktree> {
    const local = this.service.summaries().filter((h) => h.isLocal)
    if (!local.length) throw new LookupError(404, '이 컴퓨터의 orca가 krill에 연결돼 있지 않다.')
    const { rows } = await this.readAll(local, (h) => this.worktreesOf(h))
    const here = await real(path)
    const all = await Promise.all(rows.map(async (r) => ({ worktree: r.worktree, root: await real(r.worktree.path) })))
    const around = all.filter((w) => contains(w.root, here))
    const depth = Math.max(...around.map((w) => w.root.length))
    const found = around.filter((w) => w.root.length === depth).map((w) => w.worktree)
    if (!found[0]) throw new LookupError(404, '현재 폴더는 orca가 관리하는 워크트리가 아니다.')
    if (found.length > 1)
      throw new LookupError(400, `같은 폴더의 워크트리가 여럿이다: ${found.map((w) => w.id).join(', ')}`)
    return found[0]
  }

  async sessions(q: {
    host?: string | undefined
    worktree?: string | undefined
    status?: CliSession['status'] | undefined
  }): Promise<{ hosts: CliHostReport[]; sessions: CliSession[] }> {
    const { hosts, rows } = await this.details(q.host)
    return {
      hosts,
      sessions: rows
        .filter((s) => (!q.worktree || s.worktreeId === q.worktree) && (!q.status || s.status === q.status))
        .map(({ lastMessage: _lastMessage, ...s }) => s),
    }
  }

  /** 같은 세션이 여러 곳에 열려 있으면 모두 낸다. */
  async session(id: string, host?: string): Promise<{ hosts: CliHostReport[]; sessions: CliSessionDetail[] }> {
    const { hosts, rows } = await this.details(host)
    const sessions = rows.filter((s) => s.id === id)
    if (!sessions.length) {
      const missed = hosts.filter((h) => h.error).map((h) => h.name)
      throw new LookupError(404, `세션이 없다: ${id}${missed.length ? `. 읽지 못한 기기: ${missed.join(', ')}` : ''}`)
    }
    return { hosts, sessions }
  }

  private async details(host?: string) {
    const r = await this.readAll(this.pick(host), async (h) => {
      const { agents, truncated } = await this.service.openAgents(h.id)
      return { rows: agents.map((a) => detail(h, a)), truncated }
    })
    return { hosts: r.hosts, rows: r.rows.sort((a, b) => order(a) - order(b) || b.updatedAt - a.updatedAt) }
  }

  private async worktreesOf(h: HostSummary) {
    const { repos, worktrees, truncated } = await this.service.worktrees(h.id)
    const rows = repos.flatMap((r) =>
      worktrees
        .filter((w) => w.repoId === r.id)
        .sort((a, b) => Number(b.isMain) - Number(a.isMain))
        .map((w) => ({
          repoId: r.id,
          hidden: r.hidden,
          worktree: {
            hostId: h.id,
            host: h.name,
            id: w.id,
            repo: r.name,
            name: w.displayName ?? w.branch,
            branch: w.branch,
            path: w.path,
            isMain: w.isMain,
          } satisfies CliWorktree,
        })),
    )
    return { rows, truncated }
  }

  /** 조회할 기기. ID가 먼저고, 이름이 겹치면 고르지 않는다. */
  private pick(host?: string): HostSummary[] {
    const all = this.service.summaries()
    if (!all.length) throw new LookupError(404, '등록한 기기가 없다. krill에서 기기를 먼저 연결한다.')
    if (host === undefined) return all
    const byId = all.filter((h) => h.id === host)
    const found = byId.length ? byId : all.filter((h) => h.name === host)
    if (!found.length) throw new LookupError(404, `기기가 없다: ${host}`)
    if (found.length > 1)
      throw new LookupError(
        400,
        `이름이 ${host}인 기기가 여럿이다. ID로 지정한다: ${found.map((h) => h.id).join(', ')}`,
      )
    return found
  }

  /** 기기들을 동시에 읽는다. 하나도 읽지 못하면 실패다. */
  private async readAll<T>(
    hosts: HostSummary[],
    read: (h: HostSummary) => Promise<{ rows: T[]; truncated: boolean }>,
  ): Promise<{ hosts: CliHostReport[]; rows: T[] }> {
    const results = await Promise.all(
      hosts.map(async (h): Promise<{ report: CliHostReport; rows: T[] }> => {
        const base = { id: h.id, name: h.name }
        if (h.state !== 'connected') {
          const error = h.state === 'connecting' ? '아직 연결 중이다.' : '연결이 끊겼다.'
          return { report: { ...base, error }, rows: [] }
        }
        try {
          const { rows, truncated } = await this.limit(read(h))
          return { report: { ...base, ...(truncated ? { truncated } : {}) }, rows }
        } catch (e) {
          return { report: { ...base, error: this.why(h, e) }, rows: [] }
        }
      }),
    )
    const reports = results.map((r) => r.report)
    if (reports.every((r) => r.error))
      throw new LookupError(502, reports.map((r) => `${r.name}: ${r.error}`).join(' / '))
    return { hosts: reports, rows: results.flatMap((r) => r.rows) }
  }

  private async limit<T>(work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Timeout()), this.timeoutMs)
    })
    try {
      return await Promise.race([work, late])
    } finally {
      clearTimeout(timer)
    }
  }

  /** 명령에 보일 이유. 주소가 섞일 수 있는 원문은 내지 않는다. */
  private why(h: HostSummary, e: unknown): string {
    this.log(`조회 실패: ${h.id.slice(0, 8)}: ${e instanceof Error ? e.constructor.name : typeof e}`)
    if (e instanceof Timeout) return `${this.timeoutMs / 1000}초 안에 답하지 않았다.`
    if (e instanceof OrcaRpcError && e.code === 'method_not_found')
      return 'orca가 이 조회를 모른다. 그 기기의 orca를 업데이트한다.'
    if (e instanceof OrcaRpcError || e instanceof UnexpectedOrcaResponse) return e.message
    return '읽지 못했다.'
  }
}

const detail = (h: HostSummary, a: OpenAgent): CliSessionDetail => ({
  hostId: h.id,
  host: h.name,
  id: a.sessionId,
  kind: a.kind,
  agent: a.agent,
  status: a.status,
  repo: a.repo,
  workspace: a.workspace,
  worktreeId: a.worktreeId,
  title: a.title,
  updatedAt: a.updatedAt,
  lastMessage: a.lastMessage,
})
