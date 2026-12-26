import type { SavedQuickCommand } from '@pitter/protocol'
import { Play, Plus } from 'lucide-react'
import { Fragment, useEffect, useState } from 'react'
import { EngineMark } from '../agent/EngineMark.js'
import type { Pane, PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { PaneSubmenu } from './PaneSubmenu.js'
import { quickContext, quickInput } from './quick.js'

export function QuickMenu({
  store,
  pane,
  agents,
  keyboard,
  keepOpen,
  back,
  close,
  add,
  run,
}: {
  store: PitterStore
  pane: Pane
  agents: readonly string[]
  keyboard: boolean
  keepOpen(): void
  back(): void
  close(): void
  add(hostId: string): void
  run(data: string): void
}) {
  const { t } = useI18n()
  const { hostId } = pane
  const [{ repo, worktreeId }] = useState(() => quickContext(store, pane))
  // Where it is saved and where it runs can differ. Looks up only the current terminal and the local device.
  const [owners] = useState(() => {
    const hosts = store.get().hosts
    const local = hosts.find((h) => h.isLocal && h.state === 'connected' && h.id !== hostId)
    const target = hosts.find((h) => h.id === hostId)
    return [...(local ? [local] : []), { id: hostId, name: target?.name ?? hostId }]
  })
  const [lists, setLists] = useState(new Map<string, SavedQuickCommand[] | null>())
  useEffect(() => {
    let alive = true
    for (const owner of owners) {
      void store
        .quickCommands(owner.id)
        .catch(() => null)
        .then((items) => {
          if (alive) setLists((prev) => new Map(prev).set(owner.id, items))
        })
    }
    return () => {
      alive = false
    }
  }, [store, owners])
  const groups = owners.map((owner) => {
    const items = lists.get(owner.id)
    const local = items?.filter((c) => c.repoId && c.repoId === repo?.id) ?? []
    const global = items?.filter((c) => !c.repoId) ?? []
    return { owner, items, local, global }
  })
  const visible = groups.filter((g) => g.local.length || g.global.length)
  const multi = owners.length > 1
  const ready = lists.size === owners.length
  const choose = (c: SavedQuickCommand) => {
    const state = store.get()
    const current = quickContext(store, pane)
    if (
      state.disconnected ||
      !state.hosts.some((h) => h.id === hostId && h.state === 'connected') ||
      current.worktreeId !== worktreeId ||
      current.repo?.id !== repo?.id
    ) {
      close()
      return
    }
    if (c.kind === 'shell') {
      run(quickInput(c))
      return
    }
    close()
    if (!worktreeId || !state.agentsAvailable[hostId]?.includes(c.agent)) return
    const tab = store.startAgent({ hostId, worktreeId }, c.agent)
    void store.sendAgent(tab, c.text)
  }
  const row = (c: SavedQuickCommand) => (
    <button
      role="menuitem"
      type="button"
      key={c.id}
      tabIndex={-1}
      disabled={c.kind === 'agent' && (!worktreeId || !agents.includes(c.agent))}
      onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
      onClick={() => choose(c)}
    >
      {c.kind === 'agent' ? (
        <EngineMark agent={c.agent} size={14} />
      ) : (
        <Play size={14} fill="currentColor" strokeWidth={0} aria-hidden />
      )}
      <strong>{c.label}</strong>
      {c.kind === 'shell' && !c.enter && <small>{t('quick.insert')}</small>}
    </button>
  )
  return (
    <PaneSubmenu
      label={t('quick.menu')}
      className="quick-menu"
      keyboard={keyboard}
      ready={ready}
      keepOpen={keepOpen}
      back={back}
    >
      {!visible.length && (
        <button type="button" role="menuitem" disabled>
          {t(!ready ? 'quick.loading' : groups.some((g) => !g.items) ? 'quick.load' : 'quick.empty')}
        </button>
      )}
      {visible.map(({ owner, local, global }, index) => (
        <Fragment key={owner.id}>
          {index > 0 && <hr />}
          {multi ? <h4>{owner.name}</h4> : !!local.length && <h4>{repo?.name}</h4>}
          {local.map(row)}
          {!multi && !!local.length && !!global.length && (
            <>
              <hr />
              <h4>{t('quick.global')}</h4>
            </>
          )}
          {global.map(row)}
        </Fragment>
      ))}
      <hr />
      {groups.map(({ owner, items }) => (
        <button
          type="button"
          role="menuitem"
          key={owner.id}
          tabIndex={-1}
          disabled={!items}
          onClick={() => add(owner.id)}
          onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
        >
          <Plus size={14} aria-hidden />
          <strong>{multi ? t('quick.addTo', { host: owner.name }) : t('quick.add')}…</strong>
        </button>
      ))}
    </PaneSubmenu>
  )
}
