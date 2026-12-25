import type {
  Connection,
  ConnectionFailure,
  ConnectionPrompt,
  ConnectionResult,
  ConnectionTerminal,
  HostKeyQuestion,
} from '@pitter/protocol'
import { isDeclined } from '../admin/unlock.js'
import type { ConnectionsClient } from './connections.js'
import type { RemoteFilesClient } from './remote-files.js'
import type { Tab } from './store.js'
import { connectionIdOf, isSshHost } from './terminal-id.js'

/** 붙는 중에 사용자에게 보이는 창. */
export type SshAsk =
  | { kind: 'host_key'; question: HostKeyQuestion }
  | { kind: 'prompt'; prompt: ConnectionPrompt }
  | { kind: 'failed'; connectionId: string; failure: ConnectionFailure }

export type SshState = {
  /** 처음 읽기 전에는 false. */
  loaded: boolean
  connections: Connection[]
  terminals: ConnectionTerminal[]
  /** 붙는 중인 연결. */
  connecting: string[]
  /** 마지막으로 열지 못한 이유. 다시 열면 지운다. */
  failed: Record<string, ConnectionFailure>
  ask?: SshAsk | undefined
  /** 만들기·고치기 창. id가 없으면 새 연결이다. */
  form?: { id?: string } | undefined
}

export const NO_SSH: SshState = { loaded: false, connections: [], terminals: [], connecting: [], failed: {} }

type Reply = string[] | null
type Opened = Extract<ConnectionResult, { state: 'opened' | 'files' }>
type Deps = {
  client: ConnectionsClient
  files: Pick<RemoteFilesClient, 'open'>
  get(): { ssh: SshState; tabs: Tab[] }
  set(patch: { ssh: SshState; tabs?: Tab[] }): void
  notify(e: unknown): void
  attach(hostId: string, terminalId: string, title: string): void
}

/** 처음 그릴 크기. 칸이 붙으면 그 칸의 크기로 바뀐다. */
const SIZE = { cols: 80, rows: 24 }

/** 저장한 서버의 목록과, 물음을 주고받으며 터미널을 여는 일. */
export function createConnectionTools(d: Deps) {
  const patch = (p: Partial<SshState>) => d.set({ ssh: { ...d.get().ssh, ...p } })
  const waiting: { ask: SshAsk; answer(r: Reply): void }[] = []
  /** 여러 서버를 함께 열어도 창은 하나씩 보인다. */
  const ask = (a: SshAsk) =>
    new Promise<Reply>((answer) => {
      waiting.push({ ask: a, answer })
      if (waiting.length === 1) patch({ ask: a })
    })

  let reading = 0
  const load = async (): Promise<void> => {
    const turn = ++reading
    try {
      const { connections, terminals } = await d.client.snapshot()
      if (turn !== reading) return
      const names = new Map(connections.map((c) => [c.id, c.name]))
      const { ssh, tabs } = d.get()
      const renamed = retitle(tabs, names)
      d.set({ ssh: { ...ssh, loaded: true, connections, terminals }, ...(renamed === tabs ? {} : { tabs: renamed }) })
    } catch (e) {
      if (turn === reading) d.notify(e)
    }
  }

  /** 물음이 끝날 때까지 잇는다. 사용자가 그만두거나 열지 못하면 undefined. */
  const follow = async (id: string, start: () => Promise<ConnectionResult>): Promise<Opened | undefined> => {
    let result = await start()
    for (;;) {
      if (result.state === 'opened' || result.state === 'files') return result
      if (result.state === 'canceled') return undefined
      if (result.state === 'prompt') {
        const { prompt } = result
        result = await d.client.answer({ attempt: prompt.attempt, answers: await ask({ kind: 'prompt', prompt }) })
      } else if (result.state === 'host_key') {
        const { question } = result
        if (!(await ask({ kind: 'host_key', question }))) return undefined
        await d.client.trust(question.connectionId, { accept: true, seen: question.seen })
        result = await start()
      } else {
        const { connectionId, failure } = result
        patch({ failed: { ...d.get().ssh.failed, [id]: failure } })
        if (!(await ask({ kind: 'failed', connectionId, failure }))) return undefined
        result = await start()
      }
    }
  }

  /** 붙는 중인 표시와 실패한 까닭을 남기며 연다. */
  const begin = async (id: string, start: () => Promise<ConnectionResult>): Promise<Opened | undefined> => {
    const { [id]: _, ...failed } = d.get().ssh.failed
    patch({ connecting: [...d.get().ssh.connecting, id], failed })
    try {
      const opened = await follow(id, start)
      if (!opened) return undefined
      const { [id]: _gone, ...rest } = d.get().ssh.failed
      patch({ failed: rest })
      return opened
    } catch (e) {
      if (!isDeclined(e)) d.notify(e)
      return undefined
    } finally {
      const { connecting } = d.get().ssh
      const at = connecting.indexOf(id)
      patch({ connecting: connecting.filter((_id, i) => i !== at) })
    }
  }

  const openShell = async (id: string): Promise<ConnectionTerminal | undefined> => {
    const opened = await begin(id, () => d.client.open(id, SIZE))
    if (opened?.state !== 'opened') return undefined
    const { terminal } = opened
    // 목록이 바뀌었다는 알림보다 답이 먼저 와도 열린 터미널로 안다.
    const { terminals } = d.get().ssh
    if (!terminals.some((x) => x.terminalId === terminal.terminalId)) patch({ terminals: [...terminals, terminal] })
    return terminal
  }

  /** 여는 중인 파일용 연결. 여러 칸이 함께 열어도 물음은 한 번만 한다. */
  const openingFiles = new Map<string, Promise<{ home: string } | undefined>>()
  const openFiles = (id: string): Promise<{ home: string } | undefined> => {
    const same = openingFiles.get(id)
    if (same) return same
    const opening = begin(id, () => d.files.open(id))
      .then((r) => (r?.state === 'files' ? { home: r.home } : undefined))
      .finally(() => openingFiles.delete(id))
    openingFiles.set(id, opening)
    return opening
  }

  return {
    loadConnections: load,
    openShell,
    openFiles,
    /** 새 터미널을 탭으로 연다. 붙는 중이면 다시 시작하지 않는다. */
    openConnection: async (id: string): Promise<void> => {
      if (d.get().ssh.connecting.includes(id)) return
      const terminal = await openShell(id)
      if (!terminal) return
      const name = d.get().ssh.connections.find((c) => c.id === id)?.name ?? ''
      d.attach(terminal.hostId, terminal.terminalId, name)
    },
    /** 떠 있는 창에 답한다. null이면 그만둔다. */
    answerSsh: (reply: Reply) => {
      const first = waiting.shift()
      patch({ ask: waiting[0]?.ask })
      first?.answer(reply)
    },
    editConnection: (form: { id?: string } | undefined) => patch({ form }),
    removeConnection: async (id: string): Promise<void> => {
      await d.client.remove(id)
      await load()
    },
  }
}

/** 연결의 이름을 바꾸면 그 터미널과 파일 탭의 이름도 바꾼다. */
function retitle(tabs: Tab[], names: Map<string, string>): Tab[] {
  let changed = false
  const next = tabs.map((tab) => {
    if (tab.kind === 'files') {
      const title = names.get(tab.connectionId)
      if (title === undefined || title === tab.title) return tab
      changed = true
      return { ...tab, title }
    }
    if (tab.kind !== 'terminal') return tab
    const panes = tab.panes.map((p) => {
      const title = isSshHost(p.hostId) ? names.get(connectionIdOf(p.hostId)) : undefined
      if (title === undefined || title === p.title) return p
      changed = true
      return { ...p, title }
    })
    return { ...tab, panes }
  })
  return changed ? next : tabs
}
