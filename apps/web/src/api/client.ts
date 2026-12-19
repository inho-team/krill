import type {
  ApiError,
  BrowserPage,
  TicketInput,
  TicketPatch,
  TicketsSnapshot,
  WorkflowInput,
  WorkflowScope,
  WorkflowsSnapshot,
  FileContent,
  FileEntry,
  GitAction,
  GitActionResult,
  GitBranch,
  GitDiff,
  GitHistory,
  GitStatus,
  ClientMessage,
  DeviceSummary,
  HostSummary,
  HostUsage,
  KrillSettings,
  MemberInput,
  MemberPatch,
  PairCode,
  PushStatus,
  PushSubscribeInput,
  RemoteSettingsPatch,
  CloudflarePatch,
  CloudflareStatus,
  RemoteStatus,
  ServerMessage,
  SettingsPatch,
  TeamInput,
  TeamPatch,
  TeamsSnapshot,
  TreeRepo,
  WhoAmI,
} from '@krill/protocol'

/** 화면이 krill 서버와 주고받는 길. 화면은 orca 형식을 모른다. */
export interface KrillClient {
  listHosts(): Promise<HostSummary[]>
  tree(hostId: string): Promise<TreeRepo[]>
  addHost(name: string, pairingCode: string): Promise<HostSummary>
  addLocalHost(name: string): Promise<HostSummary>
  removeHost(id: string): Promise<void>
  send(message: ClientMessage): void
  onMessage(listener: (message: ServerMessage) => void): () => void
  /** 서버 WebSocket이 끊겼다가 다시 열렸을 때(서버의 새 세션에는 붙은 터미널이 없다). */
  onReconnect(cb: () => void): () => void
  /** 이 화면이 맥북 창(local)인지 등록한 기기(device)인지. */
  whoami(): Promise<WhoAmI>
  /** 외부 접속 설정(로컬 화면만 쓴다). */
  remote: {
    status(): Promise<RemoteStatus>
    patch(p: RemoteSettingsPatch): Promise<RemoteStatus>
    code(): Promise<PairCode>
    devices(): Promise<DeviceSummary[]>
    revoke(id: string): Promise<void>
    /** Cloudflare Tunnel + Access 공개. */
    cloudflare(): Promise<CloudflareStatus>
    patchCloudflare(p: CloudflarePatch): Promise<CloudflareStatus>
  }
  /** 고른 워크트리의 git(Git 패널·모바일 Changes). */
  git: {
    status(hostId: string, worktreeId: string): Promise<GitStatus>
    history(hostId: string, worktreeId: string, opts: { limit: number; all: boolean }): Promise<GitHistory>
    branches(hostId: string, worktreeId: string): Promise<GitBranch[]>
    diff(hostId: string, worktreeId: string, path: string, staged: boolean): Promise<GitDiff>
    act(hostId: string, worktreeId: string, action: GitAction): Promise<GitActionResult>
  }
  /** 워크트리 파일 읽기(읽기 전용). */
  files: {
    list(hostId: string, worktreeId: string, path: string): Promise<FileEntry[]>
    read(hostId: string, worktreeId: string, path: string): Promise<FileContent>
  }
  /** krill 설정(로컬 화면과 폰이 함께 쓴다). */
  settings: {
    get(): Promise<KrillSettings>
    patch(p: SettingsPatch): Promise<KrillSettings>
  }
  /** 내 브라우저 탭(데스크톱 앱만). 바뀐 목록은 browser.changed로 온다. */
  browser: {
    open(url: string): Promise<BrowserPage>
    navigate(id: string, url: string): Promise<void>
    back(id: string): Promise<void>
    /** 새로고침. 잠든 탭이면 연다. */
    reload(id: string): Promise<void>
    close(id: string): Promise<void>
    /** 에이전트 공간을 끝낸다. 페이지와 쿠키가 사라진다. */
    finishSpace(id: string): Promise<void>
    /** 에이전트 공간을 가져와 직접 조작한다. */
    takeSpace(id: string): Promise<void>
    /** 돌려준다. saveSite면 그 사이트의 로그인을 내 브라우저에 저장한다. */
    returnSpace(id: string, saveSite?: string): Promise<void>
    /** 화면에서 본 요청에 답한다. */
    answerSpace(id: string, ask: string, allow: boolean): Promise<void>
    /** 열지 못한 로그인을 지우고 새로 저장하기 시작한다. */
    resetLogin(): Promise<void>
  }
  /** 이 폰의 웹 푸시 구독(기기 쿠키로만, 맥 창에는 없다). */
  push: {
    status(): Promise<PushStatus>
    subscribe(input: PushSubscribeInput): Promise<PushStatus>
    unsubscribe(): Promise<PushStatus>
    test(): Promise<void>
  }
  /** 기기의 엔진 사용량. refresh면 orca가 공급자에 다시 묻는다. */
  usage(hostId: string, refresh: boolean): Promise<HostUsage>
  /** 팀·팀원. 바꾸면 전체 스냅샷이 돌아온다. */
  teams: {
    list(): Promise<TeamsSnapshot>
    createTeam(input: TeamInput): Promise<TeamsSnapshot>
    patchTeam(id: string, patch: TeamPatch): Promise<TeamsSnapshot>
    deleteTeam(id: string): Promise<TeamsSnapshot>
    createMember(input: MemberInput): Promise<TeamsSnapshot>
    patchMember(id: string, patch: MemberPatch): Promise<TeamsSnapshot>
    deleteMember(id: string): Promise<TeamsSnapshot>
  }
  tickets: {
    list(): Promise<TicketsSnapshot>
    create(input: TicketInput): Promise<TicketsSnapshot>
    patch(id: string, patch: TicketPatch): Promise<TicketsSnapshot>
    delete(id: string): Promise<TicketsSnapshot>
  }
  /** 워크플로우와 실행. 바꾸면 전체 스냅샷이 돌아온다. */
  workflows: {
    list(): Promise<WorkflowsSnapshot>
    ensure(scope: WorkflowScope, ownerId: string): Promise<WorkflowsSnapshot>
    save(id: string, input: WorkflowInput): Promise<WorkflowsSnapshot>
    setOn(id: string, on: boolean): Promise<WorkflowsSnapshot>
    run(id: string): Promise<WorkflowsSnapshot>
    decide(runId: string, option: string): Promise<WorkflowsSnapshot>
    cancel(runId: string): Promise<WorkflowsSnapshot>
  }
}

export class ApiFailure extends Error {
  constructor(readonly error: ApiError) {
    super(error.message)
  }
}

/** krill 서버에 닿지 못했다(네트워크 끊김, Tailscale 너머 krill 꺼짐 등). 등록 문제와 구분한다. */
export class ServerUnreachable extends Error {}

declare global {
  interface Window {
    krill?: {
      sessionToken: string
      appVersion: string
      platform: string
      /** 데스크톱 앱 메뉴·단축키 명령(⌘T·⌘⇧B·⌘W·⌘,·⌘R). 브라우저에서는 없다. */
      onCommand?(cb: (cmd: 'new-terminal' | 'new-browser' | 'close-tab' | 'settings' | 'reload') => void): () => void
      /** 브라우저 탭의 페이지를 창의 자리에 놓는다(맥 앱만). */
      browser?: {
        place(pageId: string, bounds: { x: number; y: number; width: number; height: number } | null): void
        /** 지금 화면(data URL). 찍지 못하면 빈 글. */
        capture(pageId: string): Promise<string>
      }
      /** 잠자기 막기(데스크톱 앱만). */
      caffeinate?: { get(): Promise<boolean>; set(on: boolean): Promise<boolean> }
      /** 원격 데스크톱(Windows): 맥북 krill에 붙은 창. */
      remote?: boolean
      /** OS 알림(원격 데스크톱만). 창이 앞에 있으면 띄우지 않는다. */
      notify?(title: string, body: string, tag: string): void
    }
  }
}

/** 세션 토큰: Electron이 넣어 준 값, 개발 중에는 ?token= 쿼리. */
export function sessionToken(): string {
  return window.krill?.sessionToken ?? new URLSearchParams(location.search).get('token') ?? ''
}

/** 폰이 등록 코드로 기기를 등록한다. 서버가 기기 쿠키를 심는다. */
export async function claimDevice(code: string, name: string, base = location.origin): Promise<WhoAmI> {
  const r = await fetch(`${base}/api/v1/pair`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, name }),
  })
  const body = (await r.json()) as unknown
  if (!r.ok) throw new ApiFailure(body as ApiError)
  return body as WhoAmI
}

/**
 * 쿠키로 이미 등록한 기기인지 묻는다. 401·403이면 등록 전(undefined).
 * 그 밖의 실패(502 등)·네트워크 오류·JSON이 아닌 응답은 서버에 닿지 못한 것으로 본다.
 */
export async function deviceWhoami(base = location.origin): Promise<WhoAmI | undefined> {
  let r: Response
  try {
    r = await fetch(`${base}/api/v1/whoami`, { credentials: 'same-origin' })
  } catch (e) {
    throw new ServerUnreachable((e as Error).message)
  }
  if (r.status === 401 || r.status === 403) return undefined
  if (!r.ok) throw new ServerUnreachable(`whoami ${r.status}`)
  try {
    return (await r.json()) as WhoAmI
  } catch {
    throw new ServerUnreachable('whoami: JSON이 아닌 응답')
  }
}

/**
 * 세션 토큰이 있으면 맥북 창(Bearer·?token), 없으면 등록한 기기(쿠키)로 서버에 붙는다.
 */
export function createHttpClient(
  base = location.origin,
  token = sessionToken(),
  opts: { onRevoked?: () => void } = {},
): KrillClient {
  const listeners = new Set<(m: ServerMessage) => void>()
  const reconnects = new Set<() => void>()
  const queue: string[] = []
  let opened = false
  let ws: WebSocket | undefined
  let retry = 0

  const connect = () => {
    const query = token ? `?token=${encodeURIComponent(token)}` : ''
    ws = new WebSocket(`${base.replace(/^http/, 'ws')}/api/v1/ws${query}`)
    ws.onopen = () => {
      retry = 0
      for (const m of queue.splice(0)) ws?.send(m)
      if (opened) for (const l of reconnects) l()
      opened = true
    }
    ws.onmessage = (e) => {
      const message = JSON.parse(String(e.data)) as ServerMessage
      for (const l of listeners) l(message)
    }
    ws.onclose = (e) => {
      // 기기를 해제했으면(4401) 다시 붙지 않고 다시 읽어 등록 화면을 보인다.
      if (e.code === 4401) return (opts.onRevoked ?? (() => location.reload()))()
      // 서버(같은 앱)가 다시 뜨면 붙는다.
      setTimeout(connect, Math.min(5000, 250 * 2 ** retry++))
    }
  }
  connect()

  const call = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const r = await fetch(`${base}${path}`, {
      ...init,
      credentials: 'same-origin',
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        'content-type': 'application/json',
        ...init.headers,
      },
    })
    const body = (await r.json()) as unknown
    if (!r.ok) throw new ApiFailure(body as ApiError)
    return body as T
  }

  const q = (params: Record<string, string>) => new URLSearchParams(params).toString()
  const page = (id: string, action = '') => `/api/v1/browser/pages/${encodeURIComponent(id)}${action}`
  const space = (id: string, action = '') => `/api/v1/browser/spaces/${encodeURIComponent(id)}${action}`
  const host = (id: string) => `/api/v1/hosts/${encodeURIComponent(id)}`

  return {
    listHosts: () => call('/api/v1/hosts'),
    tree: (id) => call(`/api/v1/hosts/${encodeURIComponent(id)}/tree`),
    addHost: (name, pairingCode) =>
      call('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name, pairingCode }) }),
    addLocalHost: (name) => call('/api/v1/hosts/local', { method: 'POST', body: JSON.stringify({ name }) }),
    removeHost: async (id) => {
      await call(`/api/v1/hosts/${encodeURIComponent(id)}`, { method: 'DELETE' })
    },
    send: (m) => {
      const text = JSON.stringify(m)
      if (ws?.readyState === WebSocket.OPEN) ws.send(text)
      else queue.push(text)
    },
    onMessage: (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    onReconnect: (cb) => {
      reconnects.add(cb)
      return () => reconnects.delete(cb)
    },
    whoami: () => call('/api/v1/whoami'),
    remote: {
      status: () => call('/api/v1/remote'),
      patch: (p) => call('/api/v1/remote', { method: 'PATCH', body: JSON.stringify(p) }),
      code: () => call('/api/v1/remote/code', { method: 'POST' }),
      cloudflare: () => call('/api/v1/remote/cloudflare'),
      patchCloudflare: (p) => call('/api/v1/remote/cloudflare', { method: 'PATCH', body: JSON.stringify(p) }),
      devices: () => call('/api/v1/devices'),
      revoke: async (id) => {
        await call(`/api/v1/devices/${encodeURIComponent(id)}`, { method: 'DELETE' })
      },
    },
    git: {
      status: (h, worktree) => call(`${host(h)}/git/status?${q({ worktree })}`),
      history: (h, worktree, o) =>
        call(`${host(h)}/git/history?${q({ worktree, limit: String(o.limit), all: o.all ? '1' : '0' })}`),
      branches: (h, worktree) => call(`${host(h)}/git/branches?${q({ worktree })}`),
      diff: (h, worktree, path, staged) =>
        call(`${host(h)}/git/diff?${q({ worktree, path, staged: staged ? '1' : '0' })}`),
      act: (h, worktree, action) =>
        call(`${host(h)}/git/action`, { method: 'POST', body: JSON.stringify({ worktree, action }) }),
    },
    files: {
      list: (h, worktree, path) => call(`${host(h)}/files/list?${q({ worktree, path })}`),
      read: (h, worktree, path) => call(`${host(h)}/files/read?${q({ worktree, path })}`),
    },
    settings: {
      get: () => call('/api/v1/settings'),
      patch: (p) => call('/api/v1/settings', { method: 'PATCH', body: JSON.stringify(p) }),
    },
    browser: {
      open: (url) => call('/api/v1/browser/pages', { method: 'POST', body: JSON.stringify({ url }) }),
      navigate: (id, url) => call(page(id, '/navigate'), { method: 'POST', body: JSON.stringify({ url }) }),
      back: (id) => call(page(id, '/back'), { method: 'POST' }),
      reload: (id) => call(page(id, '/reload'), { method: 'POST' }),
      close: (id) => call(page(id), { method: 'DELETE' }),
      finishSpace: (id) => call(space(id), { method: 'DELETE' }),
      takeSpace: (id) => call(space(id, '/take'), { method: 'POST' }),
      returnSpace: (id, saveSite) =>
        call(space(id, '/return'), { method: 'POST', body: JSON.stringify(saveSite ? { saveSite } : {}) }),
      answerSpace: (id, ask, allow) =>
        call(space(id, '/answer'), { method: 'POST', body: JSON.stringify({ ask, allow }) }),
      resetLogin: () => call('/api/v1/browser/login/reset', { method: 'POST' }),
    },
    push: {
      status: () => call('/api/v1/push'),
      subscribe: (input) => call('/api/v1/push/subscribe', { method: 'POST', body: JSON.stringify(input) }),
      unsubscribe: () => call('/api/v1/push/subscribe', { method: 'DELETE' }),
      test: async () => {
        await call('/api/v1/push/test', { method: 'POST' })
      },
    },
    usage: (h, refresh) => call(`${host(h)}/usage${refresh ? '?refresh=1' : ''}`),
    teams: {
      list: () => call('/api/v1/teams'),
      createTeam: (input) => call('/api/v1/teams', { method: 'POST', body: JSON.stringify(input) }),
      patchTeam: (id, p) =>
        call(`/api/v1/teams/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(p) }),
      deleteTeam: (id) => call(`/api/v1/teams/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      createMember: (input) => call('/api/v1/members', { method: 'POST', body: JSON.stringify(input) }),
      patchMember: (id, p) =>
        call(`/api/v1/members/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(p) }),
      deleteMember: (id) => call(`/api/v1/members/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    },
    tickets: {
      list: () => call('/api/v1/tickets'),
      create: (input) => call('/api/v1/tickets', { method: 'POST', body: JSON.stringify(input) }),
      patch: (id, p) => call(`/api/v1/tickets/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(p) }),
      delete: (id) => call(`/api/v1/tickets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    },
    workflows: {
      list: () => call('/api/v1/workflows'),
      ensure: (scope, ownerId) =>
        call('/api/v1/workflows/ensure', { method: 'POST', body: JSON.stringify({ scope, ownerId }) }),
      save: (id, input) =>
        call(`/api/v1/workflows/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) }),
      setOn: (id, on) =>
        call(`/api/v1/workflows/${encodeURIComponent(id)}/on`, { method: 'POST', body: JSON.stringify({ on }) }),
      run: (id) => call(`/api/v1/workflows/${encodeURIComponent(id)}/run`, { method: 'POST' }),
      decide: (runId, option) =>
        call(`/api/v1/runs/${encodeURIComponent(runId)}/decide`, { method: 'POST', body: JSON.stringify({ option }) }),
      cancel: (runId) => call(`/api/v1/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' }),
    },
  }
}
