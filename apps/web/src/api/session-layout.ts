import { memberOf } from '@pitter/protocol'
import { assistantLook } from './assistant-tab.js'
import { restoreLayout, type Layout as SplitLayout } from '../terminal/pane-layout.js'
import { connectionIdOf, isSshHost } from './terminal-id.js'
import type { ChatIdentity, PitterState, Tab, WorktreeRef } from './store.js'

const key = 'pitter.spaces.layout.v1'
type Saved =
  /** A channel tab. It belongs to no device, so hostId is empty. */
  | { hostId: ''; roomId: string; title: string }
  | { hostId: string; sessionId: string }
  | {
      hostId: string
      terminals: string[]
      chats?: (ChatIdentity & { terminalId: string })[]
      sizes: number[]
      layout?: SplitLayout
      shown?: string
    }
type Layout = { tabs: Saved[]; active: number; selected?: WorktreeRef }

function read(storage: Storage): Layout {
  try {
    const data = JSON.parse(storage.getItem(key) ?? 'null') as Layout
    if (
      Array.isArray(data?.tabs) &&
      Number.isInteger(data.active) &&
      (!data.selected || (typeof data.selected.hostId === 'string' && typeof data.selected.worktreeId === 'string')) &&
      data.tabs.every(
        (t) =>
          typeof t?.hostId === 'string' &&
          ('roomId' in t
            ? typeof t.roomId === 'string' && typeof t.title === 'string'
            : 'sessionId' in t
              ? typeof t.sessionId === 'string'
              : Array.isArray(t.terminals) &&
                t.terminals.length > 0 &&
                t.terminals.every((id) => typeof id === 'string') &&
                Array.isArray(t.sizes) &&
                t.sizes.length === t.terminals.length &&
                t.sizes.every((n) => Number.isFinite(n) && n > 0)),
      )
    )
      return data
  } catch {
    /* Opens the screen even when storage is blocked. */
  }
  return { tabs: [], active: -1 }
}

type Live = { id: string; title?: string; paneTitle?: string; ended?: boolean }
const treeTerminals = (state: PitterState, hostId: string): Live[] | undefined =>
  state.trees[hostId]?.flatMap((r) => r.worktrees.flatMap((w) => w.terminals))
const sshTerminals = ({ ssh }: PitterState, hostId: string): Live[] => {
  const title = ssh.connections.find((c) => c.id === connectionIdOf(hostId))?.name ?? ''
  return ssh.terminals.filter((x) => x.hostId === hostId).map((x) => ({ id: x.terminalId, title }))
}

// Conversations, titles and input are not saved. Only identifiers that reappear in the server list are restored.
export function sessionLayout(storage: Storage, newId: () => string) {
  const saved = read(storage)
  const pending = new Map(saved.tabs.map((t, i) => [i, t]))
  const order = new Map<string, number>()
  let selected = saved.selected
  let active = saved.active
  let last = ''
  return {
    focusChanged() {
      active = -1
    },
    selectionChanged() {
      selected = undefined
    },
    restoring: () => pending.size > 0,
    restore(state: PitterState) {
      const tabs = [...state.tabs]
      let activeTabId = state.activeTabId
      let selectedWorktree = state.selectedWorktree
      if (
        selected &&
        state.trees[selected.hostId]?.some((r) => r.worktrees.some((w) => w.id === selected?.worktreeId))
      ) {
        selectedWorktree ??= { hostId: selected.hostId, worktreeId: selected.worktreeId }
        selected = undefined
      }
      const put = (i: number, tab: Tab) => {
        order.set(tab.id, i)
        const at = tabs.findIndex((x) => (order.get(x.id) ?? Infinity) > i)
        tabs.splice(at < 0 ? tabs.length : at, 0, tab)
        if (active === i || !activeTabId) activeTabId = tab.id
      }
      for (const [i, t] of pending) {
        if ('roomId' in t) {
          pending.delete(i)
          if (!tabs.some((x) => x.kind === 'room' && x.roomId === t.roomId))
            put(i, { id: newId(), kind: 'room', roomId: t.roomId, title: t.title })
          continue
        }
        const { hostId } = t
        const host = state.hosts.find((h) => h.id === hostId)
        const remote = isSshHost(hostId)
        if (remote) {
          if (!state.ssh.loaded) continue
        } else if (!host || (host.state !== 'connected' && ('sessionId' in t || host.daemon?.state !== 'connected')))
          continue
        let tab: Tab
        if ('sessionId' in t) {
          const s = state.agents[hostId]?.find((a) => a.sessionId === t.sessionId)
          const main =
            state.assistant?.hostId === hostId && state.assistant.sessionId === t.sessionId
              ? state.assistant
              : undefined
          if (!s && !main) continue
          pending.delete(i)
          if (tabs.some((x) => x.kind === 'agent' && x.hostId === hostId && x.sessionId === t.sessionId)) continue
          if (main) tab = { ...main, kind: 'agent', id: newId(), ...assistantLook(state) }
          else if (s) {
            const member = memberOf(state.members, s)
            tab = {
              id: newId(),
              kind: 'agent',
              hostId,
              sessionId: s.sessionId,
              worktreeId: s.worktreeId,
              agent: s.agent,
              title: member?.name ?? s.title,
              ...(member ? { memberId: member.id } : {}),
            }
          } else continue
        } else {
          const live = remote ? sshTerminals(state, hostId) : treeTerminals(state, hostId)
          if (!live) continue
          const panes = [...new Set(t.terminals)].flatMap((terminalId) => {
            const term = live.find((x) => x.id === terminalId && !x.ended)
            if (
              !term ||
              tabs.some(
                (x) => x.kind === 'terminal' && x.panes.some((p) => p.hostId === hostId && p.terminalId === terminalId),
              )
            )
              return []
            const chat = Array.isArray(t.chats) ? t.chats.find((c) => c?.terminalId === terminalId) : undefined
            const identity =
              chat && [chat.sessionId, chat.incarnation, chat.agent].every((v) => typeof v === 'string' && v.length > 0)
                ? { chat: { sessionId: chat.sessionId, incarnation: chat.incarnation, agent: chat.agent } }
                : {}
            return [
              {
                hostId,
                terminalId,
                title: term.title ?? '',
                ...(term.paneTitle ? { paneTitle: term.paneTitle } : {}),
                ...identity,
              },
            ]
          })
          if (!panes.length) {
            // Shells are gone after the server restarts. Waiting does not bring them back.
            if (remote) pending.delete(i)
            continue
          }
          pending.delete(i)
          tab = {
            id: newId(),
            kind: 'terminal',
            panes,
            layout: restoreLayout(
              t.layout,
              panes.map((p) => p.terminalId),
            ),
            ...(typeof t.shown === 'string' && panes.some((p) => p.terminalId === t.shown)
              ? { shown: hostId + '\u0000' + t.shown }
              : {}),
            sizes: panes.length === t.sizes.length ? t.sizes : panes.map(() => 1 / panes.length),
          }
        }
        put(i, tab)
      }
      return { tabs: tabs.length === state.tabs.length ? state.tabs : tabs, activeTabId, selectedWorktree }
    },
    save(state: PitterState) {
      const entries = [...pending].map(([i, tab]) => ({ i, tab, focus: i === active }))
      for (const t of state.tabs) {
        let tab: Saved
        if (t.kind === 'room') tab = { hostId: '', roomId: t.roomId, title: t.title }
        else if (t.kind === 'agent' && t.sessionId) tab = { hostId: t.hostId, sessionId: t.sessionId }
        else if (t.kind === 'terminal' && t.panes[0]) {
          const chats = t.panes.flatMap((p) =>
            p.chat
              ? [
                  {
                    terminalId: p.terminalId,
                    sessionId: p.chat.sessionId,
                    incarnation: p.chat.incarnation,
                    agent: p.chat.agent,
                  },
                ]
              : [],
          )
          const selected = t.panes.find((p) => p.hostId + '\u0000' + p.terminalId === t.shown)
          tab = {
            hostId: t.panes[0].hostId,
            terminals: t.panes.map((p) => p.terminalId),
            sizes: t.sizes,
            ...(chats.length ? { chats } : {}),
            ...(t.layout ? { layout: t.layout } : {}),
            ...(selected ? { shown: selected.terminalId } : {}),
          }
        } else continue
        entries.push({ i: order.get(t.id) ?? Infinity, tab, focus: t.id === state.activeTabId && !pending.has(active) })
      }
      entries.sort((a, b) => a.i - b.i)
      const json = JSON.stringify({
        tabs: entries.map((x) => x.tab),
        active: entries.findIndex((x) => x.focus),
        selected: state.selectedWorktree ?? selected,
      })
      if (last === json) return
      try {
        storage.setItem(key, json)
        last = json
      } catch {
        /* A failed save does not block the work. */
      }
    },
  }
}
