import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HostState, OpenAgent, OrcaRepo, OrcaTerminal, OrcaWorktree } from '@pitter/orca-client'
import type { CliHere } from '@pitter/protocol'
import { afterEach, expect } from 'vitest'
import type { CliCaller } from '../src/callers/cli-caller.js'
import { CliLookup } from '../src/callers/cli-lookup.js'
import { LookupError } from '../src/shared/errors.js'
import { HostsService } from '../src/hosts/hosts-service.js'
import type { OrcaDeps } from '../src/orca/orca-deps.js'
import { openStore } from '../src/storage/store.js'
import { fakeOrca } from './fake-orca.js'

// 명령 조회·메시지 시험이 같이 쓰는 가짜 기기.

export const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f()
})

export const agent = (over: Partial<OpenAgent> = {}): OpenAgent => ({
  sessionId: 's1',
  kind: 'chat',
  agent: 'claude',
  status: 'working',
  worktreeId: 'r1::/p/krill',
  workspace: 'krill',
  repo: 'krill',
  title: '제목',
  lastMessage: '비밀 답변',
  updatedAt: 1,
  ...over,
})
export const repo = (over: Partial<OrcaRepo> = {}): OrcaRepo => ({
  id: 'r1',
  name: 'krill',
  path: '/p/krill',
  hidden: false,
  ...over,
})
export const wt = (path: string, over: Partial<OrcaWorktree> = {}): OrcaWorktree => ({
  id: `r1::${path}`,
  repoId: 'r1',
  branch: 'main',
  path,
  isMain: false,
  ...over,
})

export const term = (handle: string, over: Partial<OrcaTerminal> = {}): OrcaTerminal => ({
  handle,
  worktreeId: 'r1::/p/krill',
  title: 'zsh',
  live: true,
  ...over,
})

export type Fake = {
  name: string
  local?: boolean
  state?: HostState
  agents?: OpenAgent[] | (() => Promise<never>)
  repos?: OrcaRepo[]
  worktrees?: OrcaWorktree[]
  terminals?: OrcaTerminal[]
  truncated?: boolean
  /** agent.show의 답(대화의 첫 ID). */
  root?: (id: string) => Promise<string>
}

/** 기기마다 다른 응답을 하는 가짜 orca. 주소(endpoint)로 기기를 가른다. */
export function fakeDeps(hosts: Fake[]): OrcaDeps {
  const of = (conn: unknown) => hosts[Number((conn as { endpoint: string }).endpoint.split('/').at(-1))]!
  const { deps } = fakeOrca()
  const connect = deps.hostConnection
  return {
    ...deps,
    pairFromCode: async (code) =>
      ({
        connection: { endpoint: `ws://secret-address/${code}` },
        status: { runtimeId: 'r', appVersion: '1.4.310', runtimeProtocolVersion: 3 },
      }) as never,
    hostConnection: (conn) => {
      const c = connect(conn)
      const state = of(conn).state
      if (state) c.start = () => void (c.state = state)
      return c
    },
    listRepos: async (conn) => of(conn).repos ?? [repo()],
    listWorktrees: async (conn) => ({
      worktrees: of(conn).worktrees ?? [wt('/p/krill', { isMain: true })],
      truncated: of(conn).truncated ?? false,
    }),
    listTerminalsPage: async (conn) => ({
      terminals: of(conn).terminals ?? [],
      truncated: of(conn).truncated ?? false,
    }),
    agentRoot: async (conn, id) => (of(conn).root ? await of(conn).root!(id) : id),
    listOpenAgents: async (conn) => {
      const a = of(conn).agents ?? []
      return { agents: typeof a === 'function' ? await a() : a, truncated: of(conn).truncated ?? false }
    },
  }
}

export async function rig(list: Fake[], timeoutMs?: number, over: Partial<OrcaDeps> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'krill-lookup-'))
  const store = openStore(dir)
  const logs: string[] = []
  const deps = { ...fakeDeps(list), ...over }
  const hosts = new HostsService(store, deps, (l) => logs.push(l))
  cleanup.push(
    () => store.close(),
    () => hosts.stop(),
  )
  const ids: string[] = []
  for (const [i, h] of list.entries()) ids.push((await hosts.addFromCode(h.name, String(i), h.local)).id)
  return { lookup: new CliLookup(hosts, (l) => logs.push(l), timeoutMs), hosts, deps, ids, logs, store, dir }
}

/** 부른 폴더. 링크가 없고 연결 워크트리도 아니다. */
export const at = (cwd: string, over: Partial<CliHere> = {}): CliHere => ({ cwd, real: cwd, ...over })
/** 다른 기기에서 부른 이. */
export const from = (hostId: string, everywhere = false): CliCaller => ({ hostId, local: false, everywhere })

/** 실패한 조회의 상태와 문구. */
export async function failure(p: Promise<unknown>) {
  const e = await p.then(
    () => undefined,
    (x: unknown) => x,
  )
  expect(e).toBeInstanceOf(LookupError)
  return { status: (e as LookupError).status, message: (e as LookupError).message }
}

export const down: HostState = {
  kind: 'disconnected',
  reason: 'connect ws://secret-address/1',
  retryAt: 0,
} as HostState
