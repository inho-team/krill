import {
  API_VERSION,
  UNLOCK_HEADER,
  type DeviceSummary,
  type PairCode,
  type RemoteStatus,
  type Unlocked,
  type UnlockStatus,
  type AgentImage,
  type AgentVisualPage,
  type ApiError,
  type VisualPageRequest,
  type AwakeAnswer,
  type AwakeSetting,
  type AwakeState,
  type DeviceListResponse,
  type LogChunk,
  type LogRequest,
  type BaseRefs,
  type CreatedWorktree,
  type CreateWorktree,
  type AppPaired,
  type ChannelAction,
  type ChannelSnapshot,
  type ConflictFix,
  type DiscardableChange,
  type DiscardResult,
  type FileContent,
  type FileEntry,
  type FoundFiles,
  type FoundText,
  type GitAction,
  type GitActionResult,
  type GitBranch,
  type GitDiff,
  type GitHistory,
  type GitStatus,
  type RemovalCheck,
  type RemovedWorktree,
  type RemoveWorktree,
  type ResolveConflictResult,
  type TextPage,
  type TicketInput,
  type TicketPatch,
  type TicketsSnapshot,
  type TreeRepo,
  type WhoAmI,
  type WriteFileResult,
  type MemberInput,
  type MemberPatch,
  type TeamInput,
  type TeamPatch,
  type TeamsSnapshot,
  type WorkflowsSnapshot,
} from '@pitter/protocol'
import type { PairTarget } from './pair-link'

export type Credentials = { origin: string; token: string; deviceName: string }

/**
 * 요청이 실패한 이유. revoked일 때만 저장한 토큰을 지운다.
 * outdated_*는 앱과 서버의 API 버전이 맞지 않는 것이다.
 */
export type Failure = 'unreachable' | 'revoked' | 'cloudflare' | 'outdated_server' | 'outdated_app' | 'refused'

export class RequestFailed extends Error {
  constructor(
    readonly reason: Failure,
    /** 서버가 준 설명. 토큰과 코드는 들어 있지 않다. */
    readonly detail?: string,
    /** 서버가 준 오류 이름. outcome_unknown이면 처리됐는지 모른다. */
    readonly code?: string,
    /** 서버가 답한 HTTP 상태. 닿지 않았으면 없다. */
    readonly status?: number,
  ) {
    super(detail ?? reason)
  }
}

const TIMEOUT_MS = 10_000

export type Fetch = typeof fetch

async function call(
  doFetch: Fetch,
  origin: string,
  path: string,
  init: {
    method?: string
    token?: string
    body?: unknown
    signal?: AbortSignal | undefined
    timeoutMs?: number
    /** 관리 잠금을 푼 표처럼 요청마다 다른 머리말. */
    headers?: Record<string, string>
  } = {},
): Promise<unknown> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), init.timeoutMs ?? TIMEOUT_MS)
  // 화면이 그만두면 요청도 끊는다.
  init.signal?.addEventListener('abort', () => abort.abort())
  try {
    const r = await doFetch(`${origin}${path}`, {
      method: init.method ?? 'GET',
      // 앱은 쿠키를 보내지도 저장하지도 않는다.
      credentials: 'omit',
      signal: abort.signal,
      headers: {
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...init.headers,
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    })
    // Access 로그인 화면으로 넘어갔다. 앱은 아직 이 로그인을 하지 않는다.
    if (/^https:\/\/[^/]+\.cloudflareaccess\.com\//.test(r.url)) throw new RequestFailed('cloudflare')
    const body: unknown = await r.json().catch(() => undefined)
    if (r.ok && body !== undefined) return body
    const error = body as Partial<ApiError> | undefined
    // 다른 서버나 중간 장비가 준 401에는 토큰을 지우지 않는다.
    if (r.status === 401 && error?.code === 'unauthorized') throw new RequestFailed('revoked')
    if (r.status === 403 && error?.code === 'forbidden') throw new RequestFailed('cloudflare', error.message)
    if (typeof error?.code === 'string') throw new RequestFailed('refused', error.message, error.code, r.status)
    throw new RequestFailed('unreachable', undefined, undefined, r.status)
  } catch (e) {
    throw e instanceof RequestFailed ? e : new RequestFailed('unreachable')
  } finally {
    clearTimeout(timer)
  }
}

function checkVersion(who: WhoAmI): void {
  if (who.kind !== 'device') throw new RequestFailed('unreachable')
  if ((who.appApi ?? 0) < API_VERSION) throw new RequestFailed('outdated_server')
  if (who.appApi! > API_VERSION) throw new RequestFailed('outdated_app')
}

/** 일회용 코드로 이 폰을 등록한다. */
export async function claim(doFetch: Fetch, target: PairTarget, name: string): Promise<Credentials> {
  const paired = (await call(doFetch, target.origin, '/api/v1/pair', {
    method: 'POST',
    body: { code: target.code, name, client: 'app' },
  })) as AppPaired
  // 옛 서버는 client를 모르고 쿠키만 준다. 토큰이 없으면 앱에서 쓸 수 없다.
  if (typeof paired.token !== 'string') throw new RequestFailed('outdated_server')
  checkVersion(paired)
  return { origin: target.origin, token: paired.token, deviceName: paired.deviceName ?? name }
}

/** 등록이 살아 있고 버전이 맞는지 본다. */
export async function check(doFetch: Fetch, c: Credentials): Promise<void> {
  checkVersion((await call(doFetch, c.origin, '/api/v1/whoami', { token: c.token })) as WhoAmI)
}

export async function tree(doFetch: Fetch, c: Credentials, hostId: string): Promise<TreeRepo[]> {
  const path = `/api/v1/hosts/${encodeURIComponent(hostId)}/tree`
  const list = await call(doFetch, c.origin, path, { token: c.token })
  if (!Array.isArray(list)) throw new RequestFailed('refused')
  return list as TreeRepo[]
}

/** 이 폰의 등록만 해제한다. */
export async function unpair(doFetch: Fetch, c: Credentials): Promise<void> {
  await call(doFetch, c.origin, '/api/v1/pair', { method: 'DELETE', token: c.token })
}

/** 파일이 있는 워크트리. */
export type FilePlace = { hostId: string; worktreeId: string }

const filesUrl = (at: FilePlace, name: string, query: Record<string, string | number> = {}) =>
  `/api/v1/hosts/${encodeURIComponent(at.hostId)}/files/${name}?${Object.entries({ worktree: at.worktreeId, ...query })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&')}`
/** 찾기는 큰 저장소에서 오래 걸린다. */
const FIND_MS = 30_000

/** 워크트리의 파일을 읽는다. 답이 약속한 모양이 아니면 거절로 본다. */
export function files(doFetch: Fetch, c: Credentials, at: FilePlace) {
  const get = async <T>(url: string, ok: (v: unknown) => boolean, signal?: AbortSignal, timeoutMs?: number) => {
    const v = await call(doFetch, c.origin, url, { token: c.token, signal, ...(timeoutMs ? { timeoutMs } : {}) })
    if (!ok(v)) throw new RequestFailed('refused')
    return v as T
  }
  const has = (key: string) => (v: unknown) => typeof v === 'object' && v !== null && key in v
  const raw = (path: string) => ({
    uri: `${c.origin}${filesUrl(at, 'raw', { path })}`,
    headers: { authorization: `Bearer ${c.token}` },
  })
  return {
    list: (path: string, signal?: AbortSignal) =>
      get<FileEntry[]>(filesUrl(at, 'list', { path }), Array.isArray, signal),
    find: (query: string, signal: AbortSignal) =>
      get<FoundFiles>(filesUrl(at, 'find', { query }), has('files'), signal, FIND_MS),
    search: async (query: string, signal: AbortSignal): Promise<FoundText> => {
      const body = { worktree: at.worktreeId, query, caseSensitive: false, wholeWord: false, regex: false }
      const url = `/api/v1/hosts/${encodeURIComponent(at.hostId)}/files/search`
      const v = await call(doFetch, c.origin, url, { method: 'POST', token: c.token, body, signal, timeoutMs: 60_000 })
      if (!has('files')(v)) throw new RequestFailed('refused')
      return v as FoundText
    },
    text: (path: string, offset: number, signal?: AbortSignal) =>
      get<TextPage>(filesUrl(at, 'text', { path, offset }), has('size'), signal, FIND_MS),
    /** 고치려고 통째로 읽는다. version이 있어야 저장할 수 있다. */
    read: (path: string, signal?: AbortSignal) =>
      get<FileContent>(filesUrl(at, 'read', { path }), has('content'), signal, FIND_MS),
    /** version이 디스크와 같을 때만 쓴다. 다시 보내도 같은 글이면 안전하다. */
    write: async (a: { path: string; content: string; version: string; recreate?: true }) => {
      const url = `/api/v1/hosts/${encodeURIComponent(at.hostId)}/files/write`
      const body = { worktree: at.worktreeId, ...a }
      const v = await call(doFetch, c.origin, url, { method: 'POST', token: c.token, body, timeoutMs: FIND_MS })
      if (!has('state')(v)) throw new RequestFailed('refused')
      return v as WriteFileResult
    },
    /** 이미지, PDF, 영상을 그리는 부품에 넘길 주소. 토큰은 주소가 아니라 머리말에 싣는다. */
    raw,
    /** 내려받기 전에 크기를 안다. */
    size: async (path: string): Promise<number> => {
      const { uri, headers } = raw(path)
      const r = await doFetch(uri, { credentials: 'omit', headers: { ...headers, range: 'bytes=0-0' } }).catch(() => {
        throw new RequestFailed('unreachable')
      })
      const total = Number(/\/(\d+)$/.exec(r.headers.get('content-range') ?? '')?.[1])
      if (r.status === 416) return 0
      if (!r.ok || !Number.isSafeInteger(total)) throw new RequestFailed('refused')
      return total
    },
  }
}
export type Files = ReturnType<typeof files>

/** 워크트리를 만들고 지운다. 만들기는 저장소의 준비 스크립트까지 기다려 오래 걸릴 수 있다. */
export function worktrees(doFetch: Fetch, c: Credentials, hostId: string) {
  const base = `/api/v1/hosts/${encodeURIComponent(hostId)}/worktrees`
  const send = async <T>(path: string, key: string, init: Parameters<typeof call>[3] = {}): Promise<T> => {
    const v = await call(doFetch, c.origin, `${base}${path}`, { token: c.token, timeoutMs: GIT_MS, ...init })
    if (typeof v !== 'object' || v === null || !(key in v)) throw new RequestFailed('refused')
    return v as T
  }
  return {
    /** 새 워크트리가 갈라질 수 있는 브랜치. query가 비면 흔히 쓰는 것을 준다. */
    refs: (repoId: string, query: string, signal?: AbortSignal) =>
      send<BaseRefs>(`/refs?repo=${encodeURIComponent(repoId)}&query=${encodeURIComponent(query)}`, 'refs', {
        signal,
        timeoutMs: FIND_MS,
      }),
    /** replay면 같은 requestId가 이미 만들었는지만 확인한다. */
    create: (body: CreateWorktree) => send<CreatedWorktree>('', 'worktreeId', { method: 'POST', body }),
    /** 지우면 사라질 것. token을 지우기에 함께 보낸다. */
    removal: (worktreeId: string, signal?: AbortSignal) =>
      send<RemovalCheck>(`/removal?worktree=${encodeURIComponent(worktreeId)}`, 'token', { signal }),
    remove: (body: RemoveWorktree) => send<RemovedWorktree>('/remove', 'state', { method: 'POST', body }),
  }
}
export type Worktrees = ReturnType<typeof worktrees>

/** Bot과 팀을 만들고 고치고 지운다. 바뀐 목록은 연결로도 온다. */
export function teams(doFetch: Fetch, c: Credentials) {
  const send = async (method: string, path: string, body?: unknown): Promise<TeamsSnapshot> => {
    const v = await call(doFetch, c.origin, `/api/v1${path}`, {
      method,
      token: c.token,
      ...(body === undefined ? {} : { body }),
    })
    const snapshot = v as Partial<TeamsSnapshot> | null
    if (typeof v !== 'object' || !Array.isArray(snapshot?.teams) || !Array.isArray(snapshot.members))
      throw new RequestFailed('refused')
    return v as TeamsSnapshot
  }
  const at = (kind: 'members' | 'teams', id: string) => `/${kind}/${encodeURIComponent(id)}`
  return {
    createBot: (input: MemberInput) => send('POST', '/members', input),
    patchBot: (id: string, patch: MemberPatch) => send('PATCH', at('members', id), patch),
    removeBot: (id: string) => send('DELETE', at('members', id)),
    createTeam: (input: TeamInput) => send('POST', '/teams', input),
    patchTeam: (id: string, patch: TeamPatch) => send('PATCH', at('teams', id), patch),
    removeTeam: (id: string) => send('DELETE', at('teams', id)),
  }
}

/**
 * 관리 잠금과 그 뒤의 관리 화면. 잠금은 PIN으로 풀고, 푼 표(token)를 관리 요청마다 보낸다.
 * 잠겨 있으면 code가 locked인 RequestFailed를 던진다.
 */
export function admin(doFetch: Fetch, c: Credentials) {
  const send = async <T>(path: string, ok: (v: unknown) => boolean, init: Parameters<typeof call>[3] = {}) => {
    const v = await call(doFetch, c.origin, `/api/v1${path}`, { token: c.token, ...init })
    if (!ok(v)) throw new RequestFailed('refused')
    return v as T
  }
  const has = (key: string) => (v: unknown) => typeof v === 'object' && v !== null && key in v
  const unlocked = (token: string) => ({ headers: { [UNLOCK_HEADER]: token } })
  return {
    status: () => send<UnlockStatus>('/unlock', has('pinSet')),
    /** 틀리면 pin_wrong, 다섯 번 틀렸으면 pin_locked다. */
    unlock: (pin: string) => send<Unlocked>('/unlock/pin', has('token'), { method: 'POST', body: { pin } }),
    lock: () => send<{ ok: boolean }>('/unlock', has('ok'), { method: 'DELETE' }),
    devices: (token: string) => send<DeviceSummary[]>('/devices', Array.isArray, unlocked(token)),
    /** 이 폰 자신이면 would_disconnect로 거절한다. 이 폰은 설정의 연결 끊기로 해제한다. */
    revoke: (token: string, id: string) =>
      send<{ ok: boolean }>(`/devices/${encodeURIComponent(id)}`, has('ok'), { method: 'DELETE', ...unlocked(token) }),
    remote: (token: string) => send<RemoteStatus>('/remote', has('enabled'), unlocked(token)),
    /** 다른 기기를 등록할 일회용 코드. */
    code: (token: string) => send<PairCode>('/remote/code', has('code'), { method: 'POST', ...unlocked(token) }),
  }
}

/** 서버가 도는 컴퓨터의 잠자기 막기. 못 하는 서버면 get이 undefined를 준다. */
export function awake(doFetch: Fetch, c: Credentials) {
  const send = async (init: Parameters<typeof call>[3]): Promise<AwakeState | undefined> => {
    const v = (await call(doFetch, c.origin, '/api/v1/awake', { token: c.token, ...init })) as Partial<AwakeAnswer>
    if (typeof v !== 'object' || v === null || typeof v.supported !== 'boolean') throw new RequestFailed('refused')
    if (!v.supported) return undefined
    const { supported: _supported, ...state } = v as AwakeAnswer & { supported: true }
    return state
  }
  return {
    get: () => send({}),
    set: (setting: AwakeSetting) => send({ method: 'PUT', body: setting }),
  }
}

/** 서버가 도는 컴퓨터의 Pitter와 시뮬레이터가 남긴 최근 로그. */
export function logs(doFetch: Fetch, c: Credentials) {
  return {
    async read(req: LogRequest, signal?: AbortSignal): Promise<LogChunk> {
      const v = (await call(doFetch, c.origin, '/api/v1/logs/read', {
        token: c.token,
        method: 'POST',
        body: req,
        signal,
      })) as Partial<LogChunk>
      if (typeof v?.log !== 'string' || !Array.isArray(v.lines)) throw new RequestFailed('refused')
      return v as LogChunk
    },
  }
}

/** 그 컴퓨터의 시뮬레이터와 에뮬레이터. */
export function devices(doFetch: Fetch, c: Credentials, hostId: string) {
  const base = `/api/v1/hosts/${encodeURIComponent(hostId)}/devices`
  return {
    async list(): Promise<DeviceListResponse> {
      const v = (await call(doFetch, c.origin, base, { token: c.token })) as Partial<DeviceListResponse>
      if (!Array.isArray(v?.devices)) throw new RequestFailed('refused')
      return v as DeviceListResponse
    },
    /** 화면 세션을 연다. 꺼진 기기는 켜느라 오래 걸린다. */
    async open(deviceId: string): Promise<string> {
      const v = (await call(doFetch, c.origin, `${base}/${encodeURIComponent(deviceId)}/open`, {
        token: c.token,
        method: 'POST',
        body: {},
        timeoutMs: 90_000,
      })) as { session?: unknown }
      if (typeof v?.session !== 'string') throw new RequestFailed('refused')
      return v.session
    },
  }
}

/** 에이전트 브라우저 공간을 가져오고, 돌려주고, 부탁에 답한다. 바뀐 공간은 연결로 온다. */
export function browser(doFetch: Fetch, c: Credentials) {
  // 돌려줄 때는 로그인을 저장하고 페이지를 떼느라 걸린다.
  const send = async (path: string, body?: unknown, method = 'POST') =>
    void (await call(doFetch, c.origin, `/api/v1/browser/${path}`, {
      method,
      token: c.token,
      timeoutMs: 30_000,
      ...(body === undefined ? {} : { body }),
    }))
  const space = (id: string) => `spaces/${encodeURIComponent(id)}`
  const page = (id: string) => `pages/${encodeURIComponent(id)}`
  return {
    take: (id: string) => send(`${space(id)}/take`, { remote: true }),
    giveBack: (id: string, saveSite?: string) =>
      send(`${space(id)}/return`, saveSite === undefined ? {} : { saveSite }),
    answer: (id: string, ask: string, allow: boolean) => send(`${space(id)}/answer`, { ask, allow }),
    finish: (id: string) => send(space(id), undefined, 'DELETE'),
    back: (id: string) => send(`${page(id)}/back`),
    reload: (id: string) => send(`${page(id)}/reload`),
    navigate: (id: string, url: string) => send(`${page(id)}/navigate`, { url }),
  }
}
export type BrowserApi = ReturnType<typeof browser>

/** 티켓을 만들고 고치고 지운다. 바뀐 목록은 연결로도 온다. */
export function tickets(doFetch: Fetch, c: Credentials) {
  const send = async (method: string, path: string, body?: unknown): Promise<TicketsSnapshot> => {
    const v = await call(doFetch, c.origin, `/api/v1/tickets${path}`, {
      method,
      token: c.token,
      ...(body === undefined ? {} : { body }),
    })
    if (typeof v !== 'object' || v === null || !Array.isArray((v as TicketsSnapshot).tickets))
      throw new RequestFailed('refused')
    return v as TicketsSnapshot
  }
  return {
    create: (input: TicketInput) => send('POST', '', input),
    patch: (id: string, patch: TicketPatch) => send('PATCH', `/${encodeURIComponent(id)}`, patch),
    remove: (id: string) => send('DELETE', `/${encodeURIComponent(id)}`),
  }
}
export type Tickets = ReturnType<typeof tickets>

/** 워크플로를 켜고 끄고 돌리고, 도는 실행에 답한다. 바뀐 목록은 연결로도 온다. */
export function workflows(doFetch: Fetch, c: Credentials) {
  const send = async (path: string, body: unknown = {}): Promise<WorkflowsSnapshot> => {
    const v = await call(doFetch, c.origin, `/api/v1${path}`, { method: 'POST', token: c.token, body })
    const s = v as WorkflowsSnapshot | null
    if (typeof s !== 'object' || !Array.isArray(s?.workflows) || !Array.isArray(s.runs))
      throw new RequestFailed('refused')
    return s
  }
  const flow = (id: string) => `/workflows/${encodeURIComponent(id)}`
  const run = (id: string) => `/runs/${encodeURIComponent(id)}`
  return {
    setOn: (id: string, on: boolean) => send(`${flow(id)}/on`, { on }),
    run: (id: string) => send(`${flow(id)}/run`),
    decide: (id: string, option: string) => send(`${run(id)}/decide`, { option }),
    cancel: (id: string) => send(`${run(id)}/cancel`),
  }
}
export type WorkflowsApi = ReturnType<typeof workflows>

/** 대화에 붙일 파일을 맡기고, 보낸 그림을 다시 읽는다. */
export function chat(doFetch: Fetch, c: Credentials) {
  return {
    /** 파일을 올릴 주소. 본문에 파일을 그대로 싣고, 답의 id를 보내는 말에 싣는다. */
    hold: (name: string) => ({
      uri: `${c.origin}/api/v1/files?name=${encodeURIComponent(name)}`,
      headers: { authorization: `Bearer ${c.token}` },
    }),
    /** 말에 붙인 index번째 그림. 지워졌거나 그림이 아니면 ok가 false다. */
    image: async (
      at: { hostId: string; sessionId: string },
      itemId: string,
      index: number,
      signal?: AbortSignal,
    ): Promise<AgentImage> => {
      const q = `session=${encodeURIComponent(at.sessionId)}&item=${encodeURIComponent(itemId)}&index=${index}`
      const url = `/api/v1/hosts/${encodeURIComponent(at.hostId)}/chat-image?${q}`
      const v = await call(doFetch, c.origin, url, { token: c.token, signal, timeoutMs: FIND_MS })
      if (typeof v !== 'object' || v === null || !('ok' in v)) throw new RequestFailed('refused')
      return v as AgentImage
    },
    /** 답 안의 그림 하나를 띄울 문서. 색은 지금 화면의 것을 입힌다. */
    visual: async (
      at: { hostId: string; sessionId: string },
      file: string,
      look: { lang: 'ko' | 'en'; theme: VisualPageRequest['theme'] },
      signal?: AbortSignal,
    ): Promise<AgentVisualPage> => {
      const body: VisualPageRequest = { session: at.sessionId, file, ...look }
      const url = `/api/v1/hosts/${encodeURIComponent(at.hostId)}/visual-page`
      const v = await call(doFetch, c.origin, url, { method: 'POST', token: c.token, body, signal, timeoutMs: FIND_MS })
      if (typeof v !== 'object' || v === null || !('ok' in v)) throw new RequestFailed('refused')
      return v as AgentVisualPage
    },
  }
}
export type Chat = ReturnType<typeof chat>

/** 커밋, pull, push는 원격을 기다린다. */
const GIT_MS = 120_000

/** 워크트리의 변경을 보고 커밋한다. */
export function git(doFetch: Fetch, c: Credentials, at: FilePlace) {
  const base = `/api/v1/hosts/${encodeURIComponent(at.hostId)}/git`
  const query = (q: Record<string, string>) =>
    Object.entries({ worktree: at.worktreeId, ...q })
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&')
  const get = async <T>(url: string, key: string, signal?: AbortSignal) => {
    const v = await call(doFetch, c.origin, url, { token: c.token, signal, timeoutMs: FIND_MS })
    if (typeof v !== 'object' || v === null || !(key in v)) throw new RequestFailed('refused')
    return v as T
  }
  return {
    status: (signal?: AbortSignal) => get<GitStatus>(`${base}/status?${query({})}`, 'changes', signal),
    diff: (path: string, staged: boolean, signal?: AbortSignal) =>
      get<GitDiff>(`${base}/diff?${query({ path, ...(staged ? { staged: '1' } : {}) })}`, 'kind', signal),
    history: (limit: number, signal?: AbortSignal) =>
      get<GitHistory>(`${base}/history?${query({ limit: String(limit) })}`, 'commits', signal),
    branches: async (signal?: AbortSignal): Promise<GitBranch[]> => {
      const v = await call(doFetch, c.origin, `${base}/branches?${query({})}`, {
        token: c.token,
        signal,
        timeoutMs: FIND_MS,
      })
      if (!Array.isArray(v)) throw new RequestFailed('refused')
      return v as GitBranch[]
    },
    /** 충돌 하나를 푼다. force가 아니면 충돌 표시가 남은 파일은 풀지 않는다. */
    resolve: async (path: string, fix: ConflictFix, force: boolean): Promise<ResolveConflictResult> => {
      const body = { worktree: at.worktreeId, path, fix, force }
      const v = await call(doFetch, c.origin, `${base}/resolve`, {
        method: 'POST',
        token: c.token,
        body,
        timeoutMs: GIT_MS,
      })
      return v as ResolveConflictResult
    },
    /** 버릴 수 있는 변경과 지금 상태. 버릴 때 token을 돌려주면 그 사이 바뀐 파일은 버리지 않는다. */
    discardable: async (signal?: AbortSignal) =>
      (await get<{ files: DiscardableChange[] }>(`${base}/discard?${query({})}`, 'files', signal)).files,
    discard: async (files: Pick<DiscardableChange, 'path' | 'area' | 'token'>[]): Promise<DiscardResult> => {
      const body = { worktree: at.worktreeId, files: files.map(({ path, area, token }) => ({ path, area, token })) }
      const v = await call(doFetch, c.origin, `${base}/discard`, {
        method: 'POST',
        token: c.token,
        body,
        timeoutMs: GIT_MS,
      })
      return v as DiscardResult
    },
    /** 바꾸는 요청은 다시 보내지 않는다. */
    act: async (action: GitAction): Promise<GitActionResult> => {
      const body = { worktree: at.worktreeId, action }
      const v = await call(doFetch, c.origin, `${base}/action`, {
        method: 'POST',
        token: c.token,
        body,
        timeoutMs: GIT_MS,
      })
      return v as GitActionResult
    },
  }
}
export type Git = ReturnType<typeof git>

const isSnapshot = (v: unknown): v is ChannelSnapshot => {
  const s = v as Partial<ChannelSnapshot> | null
  return (
    !!s &&
    typeof s.revision === 'number' &&
    [s.rooms, s.messages, s.runs, s.sessions].every((list) => Array.isArray(list))
  )
}

/** 채널의 지금 상태. 바뀐 것이 없으면 null이고, 컴퓨터의 pitter가 채널을 모르면 unsupported다. */
export async function channels(
  doFetch: Fetch,
  c: Credentials,
  revision: number,
): Promise<ChannelSnapshot | null | 'unsupported'> {
  try {
    const got = await call(doFetch, c.origin, `/api/v1/channels?revision=${revision}`, { token: c.token })
    if (got === null) return null
    if (!isSnapshot(got)) throw new RequestFailed('refused')
    return got
  } catch (e) {
    if (e instanceof RequestFailed && e.status === 404) return 'unsupported'
    throw e
  }
}

/** 채널에 말을 올리거나 업무 절차를 고른다. 거절한 까닭은 detail에 있다. */
export async function channelAct(doFetch: Fetch, c: Credentials, action: ChannelAction): Promise<ChannelSnapshot> {
  const got = await call(doFetch, c.origin, '/api/v1/channels', { method: 'POST', token: c.token, body: action })
  if (!isSnapshot(got)) throw new RequestFailed('refused')
  return got
}

/** 채널에서 /로 고를 수 있는 스킬. */
export async function channelSkills(doFetch: Fetch, c: Credentials): Promise<{ name: string; description: string }[]> {
  const got = await call(doFetch, c.origin, '/api/v1/channels/skills', { token: c.token })
  if (!Array.isArray(got)) throw new RequestFailed('refused')
  return got as { name: string; description: string }[]
}
