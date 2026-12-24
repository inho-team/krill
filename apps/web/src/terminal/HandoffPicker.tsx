import { Check, ChevronDown, MessageSquare, SquareTerminal, Search } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { AgentModel } from '@pitter/protocol'
import { EngineMark, engineOf } from '../agent/EngineMark.js'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

export type Destination = { agent: string; model?: string; effort?: string; detail?: string }
type Props = {
  terminal: boolean
  canLaunch: (agent: string) => boolean
  onTerminal: (terminal: boolean) => void
  agents: string[]
  value: Destination
  onPick: (next: Destination) => void
  disabled: boolean
  store: PitterStore
  hostId: string
  worktreeId: string | undefined
}

export function HandoffPicker({
  terminal,
  canLaunch,
  onTerminal,
  agents,
  value,
  onPick,
  disabled,
  store,
  hostId,
  worktreeId,
}: Props) {
  const { t } = useI18n()
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [agent, setAgent] = useState(value.agent)
  const [model, setModel] = useState<string>()
  const [query, setQuery] = useState('')
  const [catalog, setCatalog] = useState<{ agent: string; models: AgentModel[] }>()
  const models = catalog?.agent === agent ? catalog.models : undefined
  const selected = models?.find((m) => m.id === model)
  const filter = query.trim().toLowerCase()
  const shown = models?.filter((m) => (m.label + ' ' + m.id).toLowerCase().includes(filter))
  const choose = (m?: AgentModel, effort?: { value: string; label: string }) => {
    if (!agents.includes(agent)) return
    onPick({
      agent,
      ...(m ? { model: m.id, detail: [m.label, effort?.label].filter(Boolean).join(' · ') } : {}),
      ...(effort ? { effort: effort.value } : {}),
    })
    panel.current?.hidePopover()
    trigger.current?.focus()
  }
  useEffect(() => {
    if (!open || !agent || !worktreeId) return
    let live = true
    void store
      .workspaceModels({ hostId, worktreeId }, agent)
      .catch(() => [])
      .then((models) => {
        if (live) setCatalog({ agent, models })
      })
    return () => {
      live = false
    }
  }, [open, store, hostId, worktreeId, agent])
  useLayoutEffect(() => {
    const popup = panel.current
    if (!open || !popup) return
    const place = () => {
      const box = trigger.current!.getBoundingClientRect()
      const above = box.top > innerHeight - box.bottom
      popup.style.maxHeight = Math.max(100, (above ? box.top : innerHeight - box.bottom) - 12) + 'px'
      popup.style.left = Math.max(8, Math.min(box.left, innerWidth - popup.offsetWidth - 8)) + 'px'
      popup.style.top = above ? 'auto' : box.bottom + 4 + 'px'
      popup.style.bottom = above ? innerHeight - box.top + 4 + 'px' : 'auto'
    }
    place()
    popup.querySelector('input')?.focus({ preventScroll: true })
    window.addEventListener('resize', place)
    const dialog = popup.closest('dialog')
    dialog?.addEventListener('scroll', place)
    return () => {
      window.removeEventListener('resize', place)
      dialog?.removeEventListener('scroll', place)
    }
  }, [open])
  return (
    <div className="handoff-field">
      <span>{t('handoff.agent')}</span>
      <button
        type="button"
        className="handoff-trigger"
        ref={trigger}
        disabled={disabled || !agents.length}
        popoverTarget={id}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        {value.agent && <EngineMark agent={value.agent} size={14} />}
        <span>
          {engineOf(value.agent).name}
          {value.detail && <small> · {value.detail}</small>}
        </span>
        {terminal ? (
          <SquareTerminal size={14} aria-label={t('menu.terminal')} />
        ) : (
          <MessageSquare size={14} aria-label={t('settings.chat')} />
        )}
        <ChevronDown size={14} aria-hidden />
      </button>
      <div
        id={id}
        ref={panel}
        role="dialog"
        aria-label={t('handoff.agent')}
        popover="auto"
        className="handoff-picker"
        onClickCapture={(e) => {
          if (e.target instanceof Element) e.target.closest('button')?.focus()
        }}
        onToggle={(e) => {
          const opening = e.currentTarget.matches(':popover-open')
          if (opening) {
            setAgent(value.agent)
            setModel(value.model)
            setQuery('')
            setCatalog(undefined)
          }
          setOpen(opening)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'Escape') {
            e.preventDefault()
            panel.current?.hidePopover()
            trigger.current?.focus()
            return
          }
          if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(e.key)) return
          const target = e.target as HTMLElement
          const horizontal = e.key === 'ArrowRight' || e.key === 'ArrowLeft'
          if (horizontal && target.tagName === 'INPUT') return
          e.preventDefault()
          const columns = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role=group]'))
          const col = target.closest<HTMLElement>('[role=group]')
          const index = col ? columns.indexOf(col) : 1
          if (horizontal) {
            columns[index + (e.key === 'ArrowRight' ? 1 : -1)]
              ?.querySelector<HTMLButtonElement>('button:enabled')
              ?.focus()
          } else {
            const buttons = Array.from(columns[index]?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? [])
            const i = buttons.findIndex((b) => b === target)
            if (i === 0 && e.key === 'ArrowUp') e.currentTarget.querySelector('input')?.focus()
            else buttons[i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
          }
        }}
      >
        <div className="handoff-search">
          {agents.some(canLaunch) && (
            <div className="handoff-surfaces">
              <button
                type="button"
                aria-label={t('settings.chat')}
                title={t('settings.chat')}
                aria-pressed={!terminal}
                onClick={() => onTerminal(false)}
              >
                <MessageSquare size={15} />
              </button>
              <button
                type="button"
                aria-label={t('menu.terminal')}
                title={t('menu.terminal')}
                aria-pressed={terminal}
                disabled={!canLaunch(value.agent)}
                onClick={() => onTerminal(true)}
              >
                <SquareTerminal size={15} />
              </button>
            </div>
          )}
          <Search size={15} />
          <input
            aria-label={t('handoff.search')}
            placeholder={t('handoff.search')}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setModel(undefined)
            }}
          />
        </div>
        <div className="handoff-columns">
          <div role="group" aria-label={t('handoff.agent')}>
            {agents.map((a) => (
              <button
                key={a}
                type="button"
                aria-pressed={a === agent}
                disabled={terminal && !canLaunch(a)}
                onClick={() => {
                  if (a !== agent) {
                    setAgent(a)
                    setModel(undefined)
                    setQuery('')
                  }
                }}
              >
                <EngineMark agent={a} size={14} />
                {engineOf(a).name}
              </button>
            ))}
          </div>
          <div role="group" aria-label={t('agent.model')}>
            {!filter && (
              <button type="button" onClick={() => choose()}>
                {t('agent.modelDefault')}
              </button>
            )}
            {!models ? (
              <p>{t('agent.modelsLoading')}</p>
            ) : !shown?.length ? (
              <p>{t(filter ? 'term.noResults' : 'agent.modelsNone')}</p>
            ) : (
              shown.map((m) => (
                <button
                  type="button"
                  key={m.id}
                  aria-pressed={m === selected}
                  onClick={() => (m.efforts.length ? setModel(m.id) : choose(m))}
                >
                  {m.label}
                  {m === selected && <Check size={14} />}
                </button>
              ))
            )}
          </div>
          {selected && selected.efforts.length > 0 && (
            <div role="group" aria-label={t('agent.effort')}>
              <button type="button" onClick={() => choose(selected)}>
                {t('handoff.default')}
              </button>
              {selected.efforts.map((e) => (
                <button
                  type="button"
                  key={e.value}
                  aria-pressed={value.agent === agent && value.model === model && value.effort === e.value}
                  onClick={() => choose(selected, e)}
                >
                  {e.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
