import {
  API_VERSION,
  daemonFailureIn,
  FileFailure,
  UNLOCK_HEADER,
  type DeviceSummary,
  type PairCode,
  type RemoteStatus,
  type Unlocked,
  type UnlockStatus,
  type AgentImage,
  type AgentVisualPage,
  type ApiError,
  type DaemonFailure,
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
  type AppPushInput,
  type AppPushStatus,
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
  type TreeRepo,
  type WhoAmI,
  type WriteFileResult,
  type MemberInput,
  type MemberPatch,
  type TeamInput,
  type TeamPatch,
  type TeamsSnapshot,
  type AssistantPatch,
} from '@pitter/protocol'
import { serverText } from '../i18n/server-text'
import type { PairTarget } from './pair-link'

export type Credentials = { origin: string; token: string; deviceName: string }

/**
 * Why a request failed. The saved token is deleted only for revoked.
 * outdated_* means the API versions of the app and server do not match.
 */
export type Failure = 'unreachable' | 'revoked' | 'cloudflare' | 'outdated_server' | 'outdated_app' | 'refused'

export class RequestFailed extends Error {
  /** The server's description, in the app's language. It contains no token or code. */
  readonly detail?: string
  constructor(
    readonly reason: Failure,
    detail?: string,
    /** The error name from the server. With outcome_unknown, it is not known whether the request was handled. */
    readonly code?: string,
    /** The HTTP status the server replied with. Absent if it was not reached. */
    readonly status?: number,
    /** Why a file operation on a saved server failed. */
    readonly failure?: FileFailure,
    /** Set when the Pitter daemon could not do the request. */
    readonly daemon?: DaemonFailure,
  ) {
    const said = serverText(detail)
    super(said ?? reason)
    if (said !== undefined) this.detail = said
  }
}

/** The file operation reason written in the reply. An unknown reason is treated as failed. */
export function failureIn(body: unknown): FileFailure | undefined {
  const e = body as { code?: unknown; failure?: unknown } | null | undefined
  return e?.code === 'file_failed' ? (FileFailure.safeParse(e.failure).data ?? 'failed') : undefined
}

const TIMEOUT_MS = 10_000

export type Fetch = typeof fetch

export async function call(
  doFetch: Fetch,
  origin: string,
  path: string,
  init: {
    method?: string
    token?: string
    body?: unknown
    /** Text to send as is instead of JSON. */
    text?: string
    signal?: AbortSignal | undefined
    timeoutMs?: number
    /** Headers that vary per request, such as the token from opening the admin lock. */
    headers?: Record<string, string>
  } = {},
): Promise<unknown> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), init.timeoutMs ?? TIMEOUT_MS)
  // If the screen gives up, cut the request too.
  init.signal?.addEventListener('abort', () => abort.abort())
  try {
    const r = await doFetch(`${origin}${path}`, {
      method: init.method ?? 'GET',
      // The app neither sends nor stores cookies.
      credentials: 'omit',
      signal: abort.signal,
      headers: {
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...init.headers,
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      ...(init.text === undefined ? {} : { body: init.text }),
    })
    // It went to the Access sign-in screen. The app does not support this sign-in yet.
    if (/^https:\/\/[^/]+\.cloudflareaccess\.com\//.test(r.url)) throw new RequestFailed('cloudflare')
    const body: unknown = await r.json().catch(() => undefined)
    if (r.ok && body !== undefined) return body
    const error = body as Partial<ApiError> | undefined
    // Do not delete the token for a 401 from another server or something in between.
    if (r.status === 401 && error?.code === 'unauthorized') throw new RequestFailed('revoked')
    if (r.status === 403 && error?.code === 'forbidden') throw new RequestFailed('cloudflare', error.message)
    if (typeof error?.code === 'string')
      throw new RequestFailed('refused', error.message, error.code, r.status, failureIn(body), daemonFailureIn(body))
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

/** Registers this phone with a one-time code. */
export async function claim(doFetch: Fetch, target: PairTarget, name: string): Promise<Credentials> {
  const paired = (await call(doFetch, target.origin, '/api/v1/pair', {
    method: 'POST',
    body: { code: target.code, name, client: 'app' },
  })) as AppPaired
  // Old servers do not know client and give only a cookie. Without a token the app cannot use it.
  if (typeof paired.token !== 'string') throw new RequestFailed('outdated_server')
  checkVersion(paired)
  return { origin: target.origin, token: paired.token, deviceName: paired.deviceName ?? name }
}

/** Checks that the registration is alive and the version matches. */
export async function check(doFetch: Fetch, c: Credentials): Promise<void> {
  checkVersion((await call(doFetch, c.origin, '/api/v1/whoami', { token: c.token })) as WhoAmI)
}

export async function tree(doFetch: Fetch, c: Credentials, hostId: string): Promise<TreeRepo[]> {
  const path = `/api/v1/hosts/${encodeURIComponent(hostId)}/tree`
  const list = await call(doFetch, c.origin, path, { token: c.token })
  if (!Array.isArray(list)) throw new RequestFailed('refused')
  return list as TreeRepo[]
}

/** Removes only this phone's registration. */
export async function unpair(doFetch: Fetch, c: Credentials): Promise<void> {
  await call(doFetch, c.origin, '/api/v1/pair', { method: 'DELETE', token: c.token })
}

/** The worktree the file is in. */
export type FilePlace = { hostId: string; worktreeId: string }

const filesUrl = (at: FilePlace, name: string, query: Record<string, string | number> = {}) =>
  `/api/v1/hosts/${encodeURIComponent(at.hostId)}/files/${name}?${Object.entries({ worktree: at.worktreeId, ...query })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&')}`
/** Searching takes long in a large repository. */
const FIND_MS = 30_000

/** Reads files in a worktree. A reply that is not in the agreed shape counts as a refusal. */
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
    /** Reads the whole file for editing. Saving needs version. */
    read: (path: string, signal?: AbortSignal) =>
      get<FileContent>(filesUrl(at, 'read', { path }), has('content'), signal, FIND_MS),
    /** Writes only if version matches the disk. Sending the same text again is safe. */
    write: async (a: { path: string; content: string; version: string; recreate?: true }) => {
      const url = `/api/v1/hosts/${encodeURIComponent(at.hostId)}/files/write`
      const body = { worktree: at.worktreeId, ...a }
      const v = await call(doFetch, c.origin, url, { method: 'POST', token: c.token, body, timeoutMs: FIND_MS })
      if (!has('state')(v)) throw new RequestFailed('refused')
      return v as WriteFileResult
    },
    /** The address to give to components that draw images, PDFs and video. The token goes in a header, not the address. */
    raw,
    /** Gets the size before downloading. */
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

/** Creates and deletes worktrees. Creating also waits for the repository's setup script, so it can take long. */
export function worktrees(doFetch: Fetch, c: Credentials, hostId: string) {
  const base = `/api/v1/hosts/${encodeURIComponent(hostId)}/worktrees`
  const send = async <T>(path: string, key: string, init: Parameters<typeof call>[3] = {}): Promise<T> => {
    const v = await call(doFetch, c.origin, `${base}${path}`, { token: c.token, timeoutMs: GIT_MS, ...init })
    if (typeof v !== 'object' || v === null || !(key in v)) throw new RequestFailed('refused')
    return v as T
  }
  return {
    /** Branches a new worktree can start from. With an empty query, returns the common ones. */
    refs: (repoId: string, query: string, signal?: AbortSignal) =>
      send<BaseRefs>(`/refs?repo=${encodeURIComponent(repoId)}&query=${encodeURIComponent(query)}`, 'refs', {
        signal,
        timeoutMs: FIND_MS,
      }),
    /** With replay, only checks whether the same requestId already created it. */
    create: (body: CreateWorktree) => send<CreatedWorktree>('', 'worktreeId', { method: 'POST', body }),
    /** What deleting would lose. Send token along with the delete. */
    removal: (worktreeId: string, signal?: AbortSignal) =>
      send<RemovalCheck>(`/removal?worktree=${encodeURIComponent(worktreeId)}`, 'token', { signal }),
    remove: (body: RemoveWorktree) => send<RemovedWorktree>('/remove', 'state', { method: 'POST', body }),
  }
}
export type Worktrees = ReturnType<typeof worktrees>

/** Creates, edits and deletes Bots and teams. The changed list also arrives over the connection. */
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
    patchAssistant: (patch: AssistantPatch) => send('PATCH', '/assistant', patch),
    renewAssistant: () => send('POST', '/assistant/new', {}),
    removeTeam: (id: string) => send('DELETE', at('teams', id)),
  }
}

/**
 * The admin lock and the admin screen behind it. The lock opens with a PIN, and the resulting token is sent with every admin request.
 * If locked, throws RequestFailed with code locked.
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
    /** A wrong PIN gives pin_wrong; after five wrong tries, pin_locked. */
    unlock: (pin: string) => send<Unlocked>('/unlock/pin', has('token'), { method: 'POST', body: { pin } }),
    lock: () => send<{ ok: boolean }>('/unlock', has('ok'), { method: 'DELETE' }),
    devices: (token: string) => send<DeviceSummary[]>('/devices', Array.isArray, unlocked(token)),
    /** Refuses with would_disconnect if it is this phone itself. This phone is removed with disconnect in settings. */
    revoke: (token: string, id: string) =>
      send<{ ok: boolean }>(`/devices/${encodeURIComponent(id)}`, has('ok'), { method: 'DELETE', ...unlocked(token) }),
    remote: (token: string) => send<RemoteStatus>('/remote', has('enabled'), unlocked(token)),
    /** A one-time code for registering another device. */
    code: (token: string) => send<PairCode>('/remote/code', has('code'), { method: 'POST', ...unlocked(token) }),
  }
}

/** Keeps the computer running the server awake. If the server cannot do this, get returns undefined. */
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

/** Registers this phone's app for notifications. Old servers do not have this address and refuse. */
export function appPush(doFetch: Fetch, c: Credentials) {
  const send = async (init: Parameters<typeof call>[3]): Promise<AppPushStatus> => {
    const v = (await call(doFetch, c.origin, '/api/v1/push/app', { token: c.token, ...init })) as Partial<AppPushStatus>
    if (typeof v !== 'object' || v === null || typeof v.subscribed !== 'boolean' || !v.ready)
      throw new RequestFailed('refused')
    return v as AppPushStatus
  }
  return {
    status: () => send({}),
    enable: (body: AppPushInput) => send({ method: 'POST', body }),
    disable: () => send({ method: 'DELETE' }),
    /** Fails with push_failed if Apple or Google does not accept it. */
    test: () =>
      call(doFetch, c.origin, '/api/v1/push/app/test', { method: 'POST', token: c.token, body: {}, timeoutMs: 25_000 }),
  }
}

/** Recent logs left by Pitter and the simulators on the computer running the server. */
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

/** The simulators and emulators on that computer. */
export function devices(doFetch: Fetch, c: Credentials, hostId: string) {
  const base = `/api/v1/hosts/${encodeURIComponent(hostId)}/devices`
  return {
    async list(): Promise<DeviceListResponse> {
      const v = (await call(doFetch, c.origin, base, { token: c.token })) as Partial<DeviceListResponse>
      if (!Array.isArray(v?.devices)) throw new RequestFailed('refused')
      return v as DeviceListResponse
    },
    /** Opens a screen session. A device that is off takes long because it has to boot. */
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

/** Takes over an agent's browser space, hands it back, and answers its requests. Changed spaces arrive over the connection. */
export function browser(doFetch: Fetch, c: Credentials) {
  // Handing back takes time to save the sign-in and detach the page.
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

/** Hands over files to attach to a chat, and reads sent images back. */
export function chat(doFetch: Fetch, c: Credentials) {
  return {
    /** The address for uploading a file. The body is the file as is, and the id in the reply goes with the message sent. */
    hold: (name: string) => ({
      uri: `${c.origin}/api/v1/files?name=${encodeURIComponent(name)}`,
      headers: { authorization: `Bearer ${c.token}` },
    }),
    /** The index-th image attached to a message. ok is false if it was deleted or is not an image. */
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
    /** The document that shows one visual in an answer. It takes the colors of the current screen. */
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

/** Commit, pull and push wait for the remote. */
const GIT_MS = 120_000

/** Shows a worktree's changes and commits them. */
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
    /** Resolves one conflict. Without force, a file that still has conflict markers is not resolved. */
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
    /** The change that can be discarded, and its current state. Return token when discarding, and a file changed in the meantime is not discarded. */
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
    /** Requests that change things are not sent again. */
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

/** The channel's current state. null if nothing changed, unsupported if the computer's pitter does not know channels. */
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

/** Posts to a channel or picks a workflow. The reason for a refusal is in detail. */
export async function channelAct(doFetch: Fetch, c: Credentials, action: ChannelAction): Promise<ChannelSnapshot> {
  const got = await call(doFetch, c.origin, '/api/v1/channels', { method: 'POST', token: c.token, body: action })
  if (!isSnapshot(got)) throw new RequestFailed('refused')
  return got
}

/** Skills that can be picked with / in a channel. */
export async function channelSkills(doFetch: Fetch, c: Credentials): Promise<{ name: string; description: string }[]> {
  const got = await call(doFetch, c.origin, '/api/v1/channels/skills', { token: c.token })
  if (!Array.isArray(got)) throw new RequestFailed('refused')
  return got as { name: string; description: string }[]
}
