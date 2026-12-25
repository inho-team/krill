import { completeMention, mentionTrigger, useMentions, type MentionSource, type Mention } from './mentions.js'
import { FileIcon } from '../theme/icons.js'
import type { AgentCommand, AgentCommands } from '@pitter/protocol'
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { useI18n } from '../i18n/index.js'
import { commandTrigger, commandToken, completeCommand, matchingCommands } from './command-completion.js'
import './command-picker.css'

export type CommandSource = MentionSource & {
  agent: string
  hostId?: string
  sessionId?: string
  builtins?: AgentCommand[]
  skills?: (hostId: string, worktreeId: string, agent: 'claude' | 'codex') => Promise<AgentCommands>
  commands?: (hostId: string, sessionId: string) => Promise<AgentCommands>
}

type Result = { scope: string; catalog?: AgentCommands; failed?: boolean; expires: number }

function triggers(source: CommandSource, caret: number, text: string, disabled: boolean) {
  const { agent, hostId, sessionId, worktreeId, commands, skills } = source
  const codex = agent === 'codex'
  const available = sessionId ? commands : worktreeId && (agent === 'codex' || agent === 'claude') && skills
  const trigger =
    caret >= 0 && !disabled && (available || source.builtins?.length) && hostId
      ? commandTrigger(text, caret, codex)
      : undefined
  const mention =
    caret >= 0 && !disabled && source.files && source.worktreeId && hostId ? mentionTrigger(text, caret) : undefined
  return { codex, trigger, mention, commandOpen: !!trigger && !!available }
}

function useCatalog(source: CommandSource, commandOpen: boolean) {
  const { agent, hostId, sessionId, commands, skills, worktreeId } = source
  const [result, setResult] = useState<Result>()
  const scope = JSON.stringify([hostId, sessionId, worktreeId, agent])
  const own = result?.scope === scope ? result : undefined
  const expires = own?.expires ?? 0
  useEffect(() => {
    if (!commandOpen || !hostId) return
    const load =
      sessionId && commands
        ? () => commands(hostId, sessionId)
        : !sessionId && worktreeId && skills && (agent === 'codex' || agent === 'claude')
          ? () => skills(hostId, worktreeId, agent)
          : null
    if (!load) return
    let live = true
    let timer: ReturnType<typeof setTimeout>
    let failures = 0
    const deadline = Date.now() + 330000
    const read = async () => {
      try {
        const catalog = await load()
        if (!live) return
        failures = 0
        setResult({ scope, catalog, expires: catalog.pending ? 0 : Date.now() + 60000 })
        if (!catalog.pending) return
      } catch {
        if (!live) return
        failures++
      }
      if (failures >= 3 || Date.now() + 10000 >= deadline) {
        setResult((prev) => ({
          scope,
          expires: 0,
          failed: true,
          ...(prev?.scope === scope && prev.catalog ? { catalog: prev.catalog } : {}),
        }))
      } else timer = setTimeout(read, 10000)
    }
    timer = setTimeout(read, Math.max(0, (expires ?? 0) - Date.now()))
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [commandOpen, commands, skills, hostId, sessionId, worktreeId, agent, scope, expires])
  return own
}

function pickerItems(
  source: CommandSource,
  trigger: ReturnType<typeof commandTrigger>,
  mention: ReturnType<typeof mentionTrigger>,
  found: ReturnType<typeof useMentions>,
  own: Result | undefined,
  index: number,
) {
  const items: (Mention | AgentCommand)[] = mention
    ? (found?.items ?? [])
    : trigger
      ? matchingCommands([...(source.builtins ?? []), ...(own?.catalog?.commands ?? [])], trigger)
      : []
  const current =
    items[index] && !items[index]?.unavailableReason ? index : items.findIndex((item) => !item.unavailableReason)
  return { items, current }
}

function PickerStatus({
  mention,
  empty,
  found,
  own,
  commandOpen,
}: {
  mention: boolean
  empty: boolean
  found: ReturnType<typeof useMentions>
  own: Result | undefined
  commandOpen: boolean
}) {
  const { t } = useI18n()
  return mention
    ? empty && (
        <div role="status">{t(found?.failed ? 'mention.failed' : found ? 'mention.empty' : 'mention.loading')}</div>
      )
    : ((commandOpen && (own?.failed || !own?.catalog || own.catalog.pending)) || empty) && (
        <div role="status">
          {t(
            own?.failed
              ? 'command.failed'
              : commandOpen && (!own?.catalog || own.catalog.pending)
                ? 'command.loading'
                : 'command.empty',
          )}
        </div>
      )
}

export function useCommandPicker(
  source: CommandSource,
  box: RefObject<HTMLTextAreaElement | null>,
  text: string,
  setText: (s: string) => void,
  disabled: boolean,
) {
  const { t } = useI18n()
  const id = useId()
  const [caret, setCaret] = useState(-1)
  const [index, setIndex] = useState(0)
  const selected = useRef<HTMLButtonElement>(null)
  const { codex, trigger, mention, commandOpen } = triggers(source, caret, text, disabled)
  const found = useMentions(source, source.hostId, mention?.query)
  const open = !!trigger || !!mention
  const own = useCatalog(source, commandOpen)
  const { items, current } = pickerItems(source, trigger, mention, found, own, index)
  useLayoutEffect(() => {
    selected.current?.scrollIntoView?.({ block: 'nearest' })
  }, [current, text, open, own, found])
  const dismiss = () => {
    setCaret(-1)
    setIndex(0)
  }
  const update = (el: HTMLTextAreaElement) => {
    const next = el.selectionStart === el.selectionEnd ? el.selectionStart : -1
    if (next === caret && el.value === text) return
    setCaret(next)
    setIndex(0)
  }
  const completion = useRef<ReturnType<typeof completeCommand> | null>(null)
  useLayoutEffect(() => {
    const next = completion.current
    completion.current = null
    if (next && text === next.text) box.current?.setSelectionRange(next.caret, next.caret)
  }, [box, text])
  const choose = (item: AgentCommand | Mention) => {
    const el = box.current
    if (item.unavailableReason || !el || el.value !== text || el.selectionStart !== caret || el.selectionEnd !== caret)
      return
    const next =
      item.kind === 'file'
        ? mention && completeMention(text, mention, item.description)
        : trigger && completeCommand(text, trigger, item, codex)
    if (!next) return
    completion.current = next
    dismiss()
    setText(next.text)
    el.focus()
  }
  const canSubmitEmpty = () =>
    !items.length && (mention ? found : !commandOpen || (own?.catalog && !own.catalog.pending))
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!open || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false
    if (e.key === 'Escape') dismiss()
    else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && current >= 0) {
      const step = e.key === 'ArrowDown' ? 1 : -1
      let next = current
      do {
        next = (next + step + items.length) % items.length
      } while (items[next]?.unavailableReason)
      setIndex(next)
    } else if ((e.key === 'Enter' || e.key === 'Tab') && current >= 0) choose(items[current]!)
    else if (e.key !== 'Enter' || canSubmitEmpty()) return false
    e.preventDefault()
    e.stopPropagation()
    return true
  }
  const label = t(mention ? 'mention.list' : 'command.list')
  const menu = open ? (
    <div className="command-picker" id={id} role="listbox" aria-label={label}>
      {items.map((item, i) => {
        const token = item.kind === 'file' ? item.name : commandToken(item, codex)
        const display = item.kind === 'skill' ? item.displayName : undefined
        return (
          <button
            type="button"
            tabIndex={-1}
            role="option"
            id={id + '-' + i}
            key={item.kind + item.name + i}
            ref={i === current ? selected : null}
            aria-selected={i === current}
            aria-disabled={!!item.unavailableReason}
            onMouseMove={(e) => {
              if (!item.unavailableReason && (e.movementX || e.movementY)) setIndex(i)
            }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(item)}
          >
            {item.kind === 'file' && <FileIcon size={14} />}
            {item.kind === 'skill' && (
              <svg
                aria-label={t('command.skill')}
                role="img"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
              >
                <path d="M3 7 12 2l9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5" />
              </svg>
            )}
            <span>
              <span className="command-name">
                <strong data-localized={display ? true : undefined}>{display || token}</strong>
                {display && <code>{token}</code>}
                {item.kind !== 'file' && item.argumentHint && <code>{item.argumentHint}</code>}
              </span>
              {(item.unavailableReason || (item.description && item.description !== item.name)) && (
                <small>{item.unavailableReason || item.description}</small>
              )}
            </span>
          </button>
        )
      })}
      <PickerStatus mention={!!mention} empty={!items.length} found={found} own={own} commandOpen={commandOpen} />
    </div>
  ) : null
  return {
    menu,
    key,
    update,
    dismiss,
    aria: open
      ? {
          'aria-controls': id,
          'aria-autocomplete': 'list' as const,
          'aria-activedescendant': current >= 0 ? id + '-' + current : undefined,
        }
      : {},
  }
}
