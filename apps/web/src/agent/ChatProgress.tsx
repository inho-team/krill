import { Hourglass, Loader2 } from 'lucide-react'
import { engineOf } from './EngineMark.js'
import type { AgentItem } from '@pitter/protocol'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useI18n } from '../i18n/index.js'

export function TurnClock({ start }: { start: number }) {
  const { lang, t } = useI18n()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.floor((now - start) / 1000))
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const ko = lang === 'ko'
  const time = [
    hours ? hours + (ko ? '시간' : 'h') : '',
    minutes ? (minutes % 60) + (ko ? '분' : 'm') : '',
    (seconds % 60) + (ko ? '초' : 's'),
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <div role="timer" className="turn-clock">
      {t('agent.workingFor', { time })}
    </div>
  )
}

type Position = { id: string; revision: number; sequence?: number; writer?: { id: string; size: number } }
const key = 'pitter.chat.read.v1'
function read() {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (Array.isArray(data)) return new Map<string, Position>(data)
  } catch {
    /* The chat keeps working in windows where storage is unavailable. */
  }
  return new Map<string, Position>()
}

function save(scope: string, position: Position) {
  try {
    const records = read()
    records.delete(scope)
    records.set(scope, position)
    localStorage.setItem(key, JSON.stringify([...records].slice(-200)))
  } catch {
    /* May be refused because of the storage quota or policy. */
  }
}

export function firstMissed(items: AgentItem[], previous: Position) {
  const at = items.findIndex((i) => i.id === previous.id)
  const writer = previous.writer
  if (writer && items.some((i) => i.id === writer.id && (i.text?.length ?? 0) > writer.size)) return writer.id
  if (at >= 0) {
    const last = items[at]!
    if (last.kind !== 'user' && last.revision > previous.revision) return last.id
    return items.slice(at + 1).find((i) => i.kind !== 'turn')?.id
  }
  const seq = previous.sequence
  if (seq !== undefined) return items.find((i) => i.kind !== 'turn' && i.sequence !== undefined && i.sequence > seq)?.id
}

function listen(change: () => void) {
  document.addEventListener('visibilitychange', change)
  window.addEventListener('focus', change)
  window.addEventListener('blur', change)
  return () => {
    document.removeEventListener('visibilitychange', change)
    window.removeEventListener('focus', change)
    window.removeEventListener('blur', change)
  }
}
const isVisible = () => !document.hidden
export function useChatVisible() {
  return useSyncExternalStore(listen, isVisible, () => true)
}
const visible = () => !document.hidden && document.hasFocus()

/** Remembers only the last viewed position, on one device. Does not store message text or suggested prompts. */
export function useNewMessages(
  host: string,
  session: string | undefined,
  active: boolean,
  items: AgentItem[],
  working: boolean,
  enabled: boolean,
  reveal: () => void,
) {
  const foreground = useSyncExternalStore(listen, visible, () => false)
  const scope = JSON.stringify([host, session])
  const present = active && foreground && !!session
  const seen = useRef<{ scope: string; position: Position } | null>(null)
  const [mark, setMark] = useState<{ scope: string; id: string } | null>(null)
  useLayoutEffect(() => {
    const flush = () => {
      const last = seen.current
      if (last) save(last.scope, last.position)
      seen.current = null
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [scope, present])
  useLayoutEffect(() => {
    if (!present) return
    const last = items.findLast((i) => i.kind !== 'turn' && !i.historical)
    if (!last) return
    const writer = working ? items.findLast((i) => i.kind === 'assistant' && !i.historical) : undefined
    const position = {
      id: last.id,
      revision: last.revision,
      ...(last.sequence !== undefined ? { sequence: last.sequence } : {}),
      ...(writer ? { writer: { id: writer.id, size: writer.text?.length ?? 0 } } : {}),
    }
    if (!seen.current) {
      const previous = read().get(scope)
      const id = previous && enabled ? firstMissed(items, previous) : undefined
      // Fixes the boundary at the moment of returning to the tab. Items that arrive later do not move it.
      // oxlint-disable-next-line react/set-state-in-effect
      setMark(id ? { scope, id } : null)
    }
    seen.current = { scope, position }
  }, [present, scope, items, working, enabled])
  const id = enabled && mark?.scope === scope ? mark.id : undefined
  useLayoutEffect(() => {
    if (id) reveal()
  }, [id, reveal])
  return { id, dismiss: () => setMark(null) }
}

export function NewMessages() {
  const { t } = useI18n()
  return (
    <div data-new-messages role="separator" aria-label={t('agent.newMessages')} className="new-messages">
      {t('agent.newMessages')}
    </div>
  )
}

export function TurnActivity({
  agent,
  items,
  sending,
  working,
}: {
  agent: string
  items: readonly AgentItem[]
  sending: boolean
  working: boolean
}) {
  const { t } = useI18n()
  if (!sending && !working) return null
  const last = items.findLast((row) => row.kind !== 'status' && row.kind !== 'turn')
  const name = agent === 'claude' ? 'Claude' : engineOf(agent).name
  const label = sending
    ? t('agent.sendingTo', { name })
    : last?.kind === 'user'
      ? t('agent.waitingFor', { name })
      : last?.kind === 'reasoning'
        ? t('agent.thinking')
        : t('agent.workingNow')
  return (
    <div role="status" aria-atomic="true" className="turn-activity">
      <span aria-hidden="true">
        <Loader2 size={16} />
      </span>
      <Hourglass aria-hidden="true" size={16} />
      <span>{label}</span>
    </div>
  )
}
