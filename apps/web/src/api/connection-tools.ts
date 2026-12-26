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

/** The dialog shown to the user while connecting. */
export type SshAsk =
  | { kind: 'host_key'; question: HostKeyQuestion }
  | { kind: 'prompt'; prompt: ConnectionPrompt }
  | { kind: 'failed'; connectionId: string; failure: ConnectionFailure }

export type SshState = {
  /** false before the first read. */
  loaded: boolean
  connections: Connection[]
  terminals: ConnectionTerminal[]
  /** The connections being established. */
  connecting: string[]
  /** Why the last open failed. Cleared when opened again. */
  failed: Record<string, ConnectionFailure>
  ask?: SshAsk | undefined
  /** The create/edit dialog. Without an id, it is a new connection. */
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

/** The size for the first draw. Changes to the pane's size once attached. */
const SIZE = { cols: 80, rows: 24 }

/** The list of saved servers, and opening a terminal while exchanging prompts. */
export function createConnectionTools(d: Deps) {
  const patch = (p: Partial<SshState>) => d.set({ ssh: { ...d.get().ssh, ...p } })
  const waiting: { ask: SshAsk; answer(r: Reply): void }[] = []
  /** Dialogs appear one at a time even when several servers are opened together. */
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

  /** Continues until the prompts are done. undefined if the user stops or it cannot be opened. */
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

  /** Opens while recording the connecting indicator and any failure reason. */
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
    // Recognizes the open terminal even if the answer arrives before the list change notice.
    const { terminals } = d.get().ssh
    if (!terminals.some((x) => x.terminalId === terminal.terminalId)) patch({ terminals: [...terminals, terminal] })
    return terminal
  }

  /** The file connection being opened. Prompts appear only once even when several panes open it together. */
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
    /** Opens a new terminal in a tab. Does not start over while already connecting. */
    openConnection: async (id: string): Promise<void> => {
      if (d.get().ssh.connecting.includes(id)) return
      const terminal = await openShell(id)
      if (!terminal) return
      const name = d.get().ssh.connections.find((c) => c.id === id)?.name ?? ''
      d.attach(terminal.hostId, terminal.terminalId, name)
    },
    /** Answers the open dialog. null stops. */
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

/** Renaming a connection also renames its terminal and file tabs. */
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
