import { SquareTerminal, X } from 'lucide-react'
import { useLayoutEffect, useRef, type MouseEventHandler, type ReactNode } from 'react'
import { EngineMark, engineOf } from '../agent/EngineMark.js'
import { usePitter, worktreeOf, type Pane, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import './pane-header.css'

type Props = {
  store: PitterStore
  pane: Pane
  agent?: string | undefined
  selected: boolean
  editing: boolean
  movable: boolean
  canEdit: boolean
  edit(): void
  finish(title?: string, focus?: boolean): void
  context: MouseEventHandler<HTMLDivElement>
  children?: ReactNode
}

function TitleInput({ initial, finish }: { initial: string; finish: Props['finish'] }) {
  const { t } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  const submitted = useRef(false)
  const outside = useRef(false)
  useLayoutEffect(() => {
    const el = input.current!
    el.focus()
    el.select()
    const mark = (event: PointerEvent) => {
      outside.current = event.target !== el
    }
    document.addEventListener('pointerdown', mark, true)
    return () => document.removeEventListener('pointerdown', mark, true)
  }, [])
  const done = (commit: boolean, focus: boolean) => {
    if (submitted.current) return
    submitted.current = true
    finish(commit ? input.current!.value.trim() : undefined, focus)
  }
  return (
    <input
      ref={input}
      aria-label={t('term.paneTitle')}
      placeholder={t('term.paneTitle')}
      defaultValue={initial}
      maxLength={1024}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'Escape') {
          e.preventDefault()
          done(e.key !== 'Escape', true)
        }
      }}
      onBlur={() => {
        if (submitted.current) return
        if (outside.current) done(true, false)
        else requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
      }}
    />
  )
}

function usePaneTitle({ store, pane, agent }: Pick<Props, 'store' | 'pane' | 'agent'>) {
  const { t } = useI18n()
  const summary = usePitter(store, (s) => s.agents[pane.hostId]?.find((a) => a.terminalId === pane.terminalId))
  const folder = usePitter(store, (s) => {
    const id = worktreeOf(s, pane.hostId, pane.terminalId)?.worktreeId ?? pane.worktreeId
    return id ? s.trees[pane.hostId]?.flatMap((r) => r.worktrees).find((w) => w.id === id)?.displayName : undefined
  })
  const engine = summary?.agent ?? agent
  const automatic =
    summary?.title.trim() || pane.title.trim() || (engine ? engineOf(engine).name : folder) || t('menu.terminal')
  const title = pane.paneTitle || automatic
  const detail = !engine && [folder, pane.title].find((label) => label && label !== title)
  const attention = summary?.status === 'attention'
  return { summary, engine, automatic, title, detail, attention }
}

export function PaneHeader({
  store,
  pane,
  agent,
  selected,
  editing,
  movable,
  canEdit,
  edit,
  finish,
  context,
  children,
}: Props) {
  const { t } = useI18n()
  const { summary, engine, automatic, title, detail, attention } = usePaneTitle({ store, pane, agent })
  return (
    <div
      className="pane-header"
      data-editing={editing || undefined}
      data-selected={selected}
      onContextMenuCapture={editing ? undefined : context}
    >
      {editing ? (
        <TitleInput
          initial={title}
          finish={(value, focus) => finish(!pane.paneTitle && value === automatic ? undefined : value, focus)}
        />
      ) : (
        <>
          <div className="pane-lead" title={title}>
            {summary && !attention && <i data-state={summary.status} />}
            {engine ? <EngineMark agent={engine} size={12} /> : <SquareTerminal size={12} aria-hidden />}
          </div>
          {movable && <div className="pane-grip" aria-hidden />}
          <div className="pane-labels">
            <button
              className="pane-name"
              type="button"
              title={title}
              disabled={!canEdit}
              aria-label={canEdit ? t('term.editTitle', { title }) : title}
              onClick={edit}
            >
              {title}
            </button>
            {detail && <span>{detail}</span>}
          </div>
          {children}
          {attention && !selected && <small>{t('term.needsInput')}</small>}
          {pane.paneTitle && (
            <button
              type="button"
              className="pane-remove"
              disabled={!canEdit}
              aria-label={t('term.clearTitle')}
              title={t('term.clearTitle')}
              onClick={() => finish('', true)}
            >
              <X size={12} aria-hidden />
            </button>
          )}
        </>
      )}
    </div>
  )
}
