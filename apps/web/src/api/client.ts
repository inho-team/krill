import type { ApiError, ClientMessage, HostSummary, ServerMessage, TreeRepo } from '@krill/protocol'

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
}

export class ApiFailure extends Error {
  constructor(readonly error: ApiError) {
    super(error.message)
  }
}

declare global {
  interface Window {
    krill?: {
      sessionToken: string
      appVersion: string
      platform: string
      /** 데스크톱 앱 메뉴·단축키 명령(⌘T·⌘W·⌘,). 브라우저에서는 없다. */
      onCommand?(cb: (cmd: 'new-terminal' | 'close-tab' | 'settings') => void): () => void
    }
  }
}

/** 세션 토큰: Electron이 넣어 준 값, 개발 중에는 ?token= 쿼리. */
export function sessionToken(): string {
  return window.krill?.sessionToken ?? new URLSearchParams(location.search).get('token') ?? ''
}

export function createHttpClient(base = location.origin, token = sessionToken()): KrillClient {
  const listeners = new Set<(m: ServerMessage) => void>()
  const reconnects = new Set<() => void>()
  const queue: string[] = []
  let opened = false
  let ws: WebSocket | undefined
  let retry = 0

  const connect = () => {
    ws = new WebSocket(`${base.replace(/^http/, 'ws')}/api/v1/ws?token=${encodeURIComponent(token)}`)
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
    ws.onclose = () => {
      // 서버(같은 앱)가 다시 뜨면 붙는다.
      setTimeout(connect, Math.min(5000, 250 * 2 ** retry++))
    }
  }
  connect()

  const call = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const r = await fetch(`${base}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...init.headers },
    })
    const body = (await r.json()) as unknown
    if (!r.ok) throw new ApiFailure(body as ApiError)
    return body as T
  }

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
  }
}
