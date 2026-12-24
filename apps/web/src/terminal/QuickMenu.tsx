import type { QuickCommand } from '@pitter/protocol'
import { Play, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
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
  add(): void
  run(data: string): void
}) {
  const { t } = useI18n()
  const { hostId } = pane
  const [{ repo, worktreeId }] = useState(() => quickContext(store, pane))
  const [items, setItems] = useState<QuickCommand[] | null>()
  useEffect(() => {
    let alive = true
    void store.quickCommands(hostId).then(
      (list) => {
        if (alive) setItems(list)
      },
      () => {
        if (alive) setItems(null)
      },
    )
    return () => {
      alive = false
    }
  }, [store, hostId])
  const local = items?.filter((c) => c.repoId && c.repoId === repo?.id) ?? []
  const global = items?.filter((c) => !c.repoId) ?? []
  const choose = (c: QuickCommand) => {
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
  const row = (c: QuickCommand, index: number) => (
    <button
      role="menuitem"
      type="button"
      key={index}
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
      ready={items !== undefined}
      keepOpen={keepOpen}
      back={back}
    >
      {!local.length && !global.length && (
        <button type="button" role="menuitem" disabled>
          {t(items === undefined ? 'quick.loading' : items === null ? 'quick.load' : 'quick.empty')}
        </button>
      )}
      {!!local.length && <h4>{repo?.name}</h4>}
      {local.map(row)}
      {!!local.length && !!global.length && (
        <>
          <hr />
          <h4>{t('quick.global')}</h4>
        </>
      )}
      {global.map(row)}
      <hr />
      <button
        type="button"
        role="menuitem"
        tabIndex={-1}
        disabled={!items}
        onClick={add}
        onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
      >
        <Plus size={14} aria-hidden />
        {t('quick.add')}…
      </button>
    </PaneSubmenu>
  )
}
