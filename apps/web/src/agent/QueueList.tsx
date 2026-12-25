import { canSendHead, rowSend } from './queue-send.js'
import { chatEnter } from './send-shortcut.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { QueuePreview } from './QueuePreview.js'
import type { AgentQueue, QueueAction, QueuedMessage } from '@pitter/protocol'
import {
  useEffect,
  useImperativeHandle,
  type Ref,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { QueueOutcome } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { MoreIcon } from '../theme/icons.js'
import { ChevronDown, GripVertical, ListEnd, Pencil, Send, Trash2 } from 'lucide-react'

/** 접었을 때 보이는 메시지 수. */
const FOLDED = 3
/** 이 목록에서 끈 것만 받는다. 작성창에 놓아도 글로 들어가지 않는다. */
const DRAG = 'application/x-pitter-queue'
const orderOf = (list: QueuedMessage[]) => JSON.stringify(list.map((m) => m.id))
const stateOf = (m: QueuedMessage) => `${m.version}/${m.state}/${m.held}`

type Side = 'before' | 'after'
function dropSide(row: HTMLElement, y: number): Side {
  const box = row.getBoundingClientRect()
  return y < box.top + box.height / 2 ? 'before' : 'after'
}
/** 목록에서 id를 anchor 옆으로 옮긴 순서. 자리가 그대로면 undefined다. */
function movedOrder(ids: string[], id: string, side: Side, anchor: string): string[] | undefined {
  if (id === anchor || !ids.includes(id) || !ids.includes(anchor)) return
  const next = ids.filter((x) => x !== id)
  next.splice(next.indexOf(anchor) + (side === 'after' ? 1 : 0), 0, id)
  return next.every((x, i) => x === ids[i]) ? undefined : next
}

type Edit = { id: string; version: string; was: string; text: string; saving: boolean }

/** 에이전트가 일하는 동안 기기가 맡아 둔 메시지. 보낸 순서대로 입력창 위에 쌓는다. */
export function QueueList({
  ref,
  queue,
  agent,
  working,
  tight,
  mobile,
  disabled,
  visible = (text) => text,
  onAction,
  onNote,
}: {
  ref?: Ref<{ sendHead(): void }>
  queue: AgentQueue
  agent: string
  working: boolean
  tight?: boolean
  mobile: boolean
  /** 기기나 서버와 끊겨 다룰 수 없다. */
  disabled: boolean
  /** 글 앞에 붙은, 사람이 쓰지 않은 부분을 뺀다. */
  visible?(text: string): string
  onAction(action: QueueAction): Promise<QueueOutcome>
  /** 입력창에 알린다. text가 있으면 고치던 글을 입력창으로 옮긴다. */
  onNote(note: string, text?: string): void
}) {
  const { t } = useI18n()
  const listId = useId()
  const [manualFold, setManualFold] = useState<boolean>()
  const [listFocus, setListFocus] = useState(false)
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState<string>()
  const [edit, setEdit] = useState<Edit>()
  /** 누른 메시지와 그때의 상태. 기기가 받아도 목록에서 바뀔 때까지 기다린다. */
  const [pressed, setPressed] = useState<Record<string, string>>({})
  const [unknown, setUnknown] = useState<string>()
  const [resuming, setResuming] = useState(false)
  /** 옮긴 뒤 기기가 새 목록을 줄 때까지 보일 순서. base가 지금 목록과 다르면 버린다. */
  const [moved, setMoved] = useState<{ base: string; ids: string[] }>()
  const [moving, setMoving] = useState(false)
  const [said, setSaid] = useState('')
  const [drag, setDrag] = useState<string>()
  const [drop, setDrop] = useState<{ id: string; side: Side }>()
  /** 키보드로 옮긴 손잡이. DOM에서 자리가 바뀌면 포커스를 잃으므로 다시 준다. */
  const refocus = useRef<string>(undefined)
  const root = useRef<HTMLElement>(null)
  const { paused } = queue
  const autoFold = !mobile && manualFold === undefined && !edit && !listFocus && !drag
  const folded = manualFold ?? (autoFold && !!tight)

  if (moved && moved.base !== orderOf(queue.messages)) setMoved(undefined)
  const messages = moved ? moved.ids.flatMap((id) => queue.messages.find((m) => m.id === id) ?? []) : queue.messages
  const order = orderOf(messages)
  useLayoutEffect(() => {
    const id = refocus.current
    if (!id) return
    refocus.current = undefined
    const card = [...(root.current?.querySelectorAll<HTMLElement>('[data-queued]') ?? [])].find(
      (el) => el.dataset.queued === id,
    )
    card?.querySelector<HTMLElement>('.queue-grip')?.focus()
  }, [order, open])

  if (!paused && resuming) setResuming(false)
  // 고치는 사이 메시지가 전달되면 쓰던 글을 버리지 않는다. 저장 중이면 그 결과를 보고 정한다.
  useEffect(() => {
    if (!edit || edit.saving || messages.some((m) => m.id === edit.id)) return
    // 입력창에 넘기는 일과 함께 끝내야 같은 글을 두 번 넘기지 않는다.
    // oxlint-disable-next-line react/set-state-in-effect
    setEdit(undefined)
    if (edit.text !== edit.was) onNote(t('queue.orphan'), edit.text)
  }, [edit, messages, onNote, t])

  const press = async (m: QueuedMessage, op: 'send' | 'remove') => {
    setMenu(undefined)
    setUnknown(undefined)
    setPressed((p) => ({ ...p, [m.id]: stateOf(m) }))
    const got = await onAction({ op, messageId: m.id })
    if (got === 'done') return
    setPressed((p) => ({ ...p, [m.id]: '' }))
    if (got === 'unknown') setUnknown(m.id)
    if (got === 'gone') onNote(t('queue.gone'))
  }
  useImperativeHandle(ref, () => ({
    sendHead() {
      const head = messages[0]
      if (
        !head ||
        moved ||
        !canSendHead(queue, agent, working) ||
        disabled ||
        moving ||
        edit ||
        resuming ||
        unknown ||
        pressed[head.id] === stateOf(head)
      )
        return
      void press(head, 'send')
    },
  }))
  if (!messages.length) return null
  const move = async (id: string, side: Side, anchorId: string) => {
    const ids = messages.map((m) => m.id)
    const next = movedOrder(ids, id, side, anchorId)
    if (!next || moving || disabled) return
    const at = next.indexOf(id)
    // 접힌 곳으로 옮기면 펼쳐서 옮긴 메시지를 계속 보인다.
    if (at >= FOLDED) setOpen(true)
    setUnknown(undefined)
    setMoving(true)
    setMoved({ base: orderOf(queue.messages), ids: next })
    setSaid(t('queue.movedTo', { n: at + 1, total: next.length }))
    const got = await onAction({ op: 'move', messageId: id, side, anchorId })
    setMoving(false)
    if (got === 'done') return
    setMoved(undefined)
    setSaid('')
    if (got === 'unknown') setUnknown(id)
    if (got === 'gone') onNote(t('queue.gone'))
    if (got === 'changed') onNote(t('queue.moveChanged'))
  }
  const save = async (m: QueuedMessage, e: Edit) => {
    const shown = visible(m.text)
    const text = e.text.trim()
    // 결과를 모르던 저장이 실제로는 된 경우도 여기서 끝난다.
    if (text === shown) return setEdit(undefined)
    setUnknown(undefined)
    setEdit({ ...e, saving: true })
    const hidden = m.text.slice(0, m.text.length - shown.length)
    const got = await onAction({ op: 'edit', messageId: e.id, version: e.version, text: hidden + text })
    if (got === 'unknown' || got === 'failed') {
      setEdit({ ...e, saving: false })
      if (got === 'unknown') setUnknown(e.id)
      return
    }
    setEdit(undefined)
    if (got !== 'done') onNote(t('queue.orphan'), text)
  }
  const resume = async () => {
    setUnknown(undefined)
    setResuming(true)
    const got = await onAction({ op: 'resume' })
    if (got === 'done') return
    setResuming(false)
    if (got === 'unknown') onNote(t('queue.unknown'))
  }

  const more = messages.length - FOLDED
  const shown = messages.filter((m, i) => open || i < FOLDED || m.id === edit?.id)
  const small = { fontSize: 12, lineHeight: 1.45, color: 'var(--muted)' } as const
  const heading = () => (
    <div
      style={{
        ...small,
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: mobile ? '0 5px 4px' : '0 6px',
        minHeight: mobile ? undefined : 32,
      }}
    >
      {mobile ? (
        <span style={{ flex: 1, minWidth: 0 }}>
          {t('queue.title', { n: messages.length })}
          {paused && ` · ${t('queue.paused')}`}
        </span>
      ) : (
        <button
          type="button"
          className="queue-fold"
          aria-controls={listId}
          aria-expanded={!folded}
          onClick={() => setManualFold(!folded)}
        >
          {folded ? t('queue.title', { n: messages.length }) : t(paused ? 'queue.paused' : 'queue.heading')}
          <ChevronDown size={12} style={{ transform: folded ? '' : 'rotate(180deg)' }} />
        </button>
      )}
      {paused && (
        <Action mobile={mobile} primary disabled={disabled || resuming} onClick={() => void resume()}>
          {t('queue.resume')}
        </Action>
      )}
      {more > 0 && (mobile || !folded) && (
        <Action mobile={mobile} onClick={() => setOpen(!open)}>
          {open ? t('queue.less') : t('queue.more', { n: more })}
        </Action>
      )}
    </div>
  )
  const list = () => (
    <ul
      id={listId}
      data-auto-fold={autoFold || undefined}
      onFocus={() => setListFocus(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setListFocus(false)
      }}
      hidden={!mobile && folded}
      style={{
        position: 'relative',
        listStyle: 'none',
        margin: 0,
        padding: mobile ? 0 : '0 6px 6px',
        display: !mobile && folded ? 'none' : 'flex',
        flexDirection: 'column',
        gap: mobile ? 6 : 0,
        maxHeight: mobile ? '36vh' : edit ? 288 : 160,
        overflowY: 'auto',
      }}
    >
      {shown.map((m) => {
        const e = edit?.id === m.id ? edit : undefined
        const waiting = pressed[m.id] === stateOf(m)
        const locked = disabled || waiting
        const grip = !mobile && !e && !!queue.movable && messages.length > 1
        const at = messages.indexOf(m)
        const mark = drop?.id === m.id && drag !== m.id ? drop.side : undefined
        const action = rowSend(queue, m, agent, working)
        const send = action !== 'wait' && (
          <Action
            mobile={mobile}
            icon={<Send size={12} />}
            caption={t(action === 'interrupt' ? 'queue.interrupt' : 'queue.sendLabel')}
            disabled={locked}
            onClick={() => void press(m, 'send')}
          >
            {t(action === 'interrupt' ? 'queue.interrupt' : 'queue.send')}
          </Action>
        )
        const tools = (
          <>
            {m.editable && (
              <Action
                mobile={mobile}
                icon={<Pencil size={14} />}
                disabled={locked || !!edit}
                onClick={() => {
                  const text = visible(m.text)
                  setMenu(undefined)
                  setEdit({ id: m.id, version: m.version, was: text, text, saving: false })
                }}
              >
                {t('queue.edit')}
              </Action>
            )}
            <Action
              mobile={mobile}
              icon={<Trash2 size={14} />}
              disabled={locked}
              onClick={() => void press(m, 'remove')}
            >
              {t('queue.remove')}
            </Action>
          </>
        )
        return (
          <li
            key={m.id}
            data-queued={m.id}
            tabIndex={mobile ? undefined : -1}
            onPointerUp={(event) => {
              if (mobile || event.pointerType !== 'touch' || !(event.target as Element).closest('.queue-text')) return
              event.currentTarget.focus({ preventScroll: true })
            }}
            aria-busy={waiting || e?.saving || undefined}
            onDragOver={(ev) => {
              if (!drag || !ev.dataTransfer.types.includes(DRAG)) return
              ev.preventDefault()
              const side = dropSide(ev.currentTarget, ev.clientY)
              if (drop?.id !== m.id || drop.side !== side) setDrop({ id: m.id, side })
            }}
            onDrop={(ev) => {
              // 빠르게 놓으면 마지막 dragover가 그려지기 전에 drop이 도착할 수 있다.
              if (!drag || !ev.dataTransfer.types.includes(DRAG)) return
              ev.preventDefault()
              setDrag(undefined)
              setDrop(undefined)
              void move(drag, dropSide(ev.currentTarget, ev.clientY), m.id)
            }}
            style={{
              border: mobile || m.held ? `1px solid ${m.held ? 'var(--amberline)' : 'var(--line2)'}` : 'none',
              borderRadius: mobile ? 10 : 0,
              padding: mobile ? '7px 8px 7px 12px' : '6px 10px',
              background: mobile ? 'var(--surface)' : 'transparent',
              boxShadow: mark ? `0 ${mark === 'before' ? -3 : 3}px 0 -1px var(--accent)` : undefined,
              opacity: waiting || drag === m.id ? 0.55 : 1,
              flex: 'none',
            }}
          >
            {e ? (
              <Editor
                edit={e}
                mobile={mobile}
                canSave={!disabled && !e.saving && (!!e.text.trim() || !!m.files?.length)}
                onChange={(text) => setEdit({ ...e, text })}
                onSave={() => void save(m, e)}
                onCancel={() => setEdit(undefined)}
              />
            ) : (
              <div
                className={mobile ? undefined : 'queue-line'}
                style={{
                  position: 'relative',
                  display: 'flex',
                  gap: mobile ? 8 : 4,
                  alignItems: mobile ? 'center' : undefined,
                }}
              >
                {!mobile && (
                  <span className="queue-symbol" aria-hidden="true">
                    <ListEnd size={14} />
                  </span>
                )}
                {grip && (
                  <button
                    className="queue-grip"
                    aria-label={t('queue.move')}
                    title={t('queue.moveTip')}
                    // disabled로 막으면 옮기는 동안 포커스를 잃는다. 막는 일은 move가 한다.
                    aria-disabled={locked || moving || undefined}
                    draggable={!locked && !moving}
                    onDragStart={(ev) => {
                      ev.dataTransfer.setData(DRAG, m.id)
                      ev.dataTransfer.effectAllowed = 'move'
                      const card = ev.currentTarget.closest('li')
                      if (card) ev.dataTransfer.setDragImage(card, 12, 12)
                      setDrag(m.id)
                    }}
                    onDragEnd={() => {
                      setDrag(undefined)
                      setDrop(undefined)
                    }}
                    onKeyDown={(ev) => {
                      if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return
                      ev.preventDefault()
                      const up = ev.key === 'ArrowUp'
                      const next = messages[at + (up ? -1 : 1)]
                      if (!next || locked || moving) return
                      refocus.current = m.id
                      void move(m.id, up ? 'before' : 'after', next.id)
                    }}
                    style={{
                      width: 20,
                      height: 28,
                      flex: 'none',
                      position: 'absolute',
                      left: -3,
                      display: 'grid',
                      placeItems: 'center',
                      borderRadius: 5,
                      color: 'var(--chat-muted)',
                    }}
                  >
                    <GripVertical size={14} />
                  </button>
                )}
                <QueuePreview mobile={mobile} text={visible(m.text)} files={m.files} tools={tools} send={send} />
                {mobile ? (
                  <button
                    aria-label={t('queue.actions')}
                    aria-expanded={menu === m.id}
                    disabled={locked}
                    onClick={() => setMenu(menu === m.id ? undefined : m.id)}
                    style={{ width: 44, height: 44, flex: 'none', display: 'grid', placeItems: 'center' }}
                  >
                    <MoreIcon size={18} />
                  </button>
                ) : null}
              </div>
            )}
            {mobile && !e && menu === m.id && (
              <div style={{ display: 'flex', flexWrap: 'wrap' }}>
                {send}
                {tools}
              </div>
            )}
            {(m.state === 'returned' || m.held) && (
              <div style={small}>{t(m.state === 'returned' ? 'queue.returned' : 'queue.held')}</div>
            )}
            {unknown === m.id && (
              <div role="alert" style={{ ...small, color: 'var(--redtext)' }}>
                {t('queue.unknown')}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
  return (
    <section
      ref={root}
      data-queue
      data-desktop={mobile ? undefined : true}
      aria-label={t('queue.title', { n: messages.length })}
      style={{
        position: 'relative',
        padding: mobile ? '4px 16px 0' : '0 16px',
        maxWidth: 768,
        width: '100%',
        margin: '0 auto',
        boxSizing: 'border-box',
      }}
    >
      <div className="queue-frame">
        {heading()}
        <span role="status" className="sr-only">
          {said}
        </span>
        {list()}
      </div>
    </section>
  )
}

function Editor(p: {
  edit: Edit
  mobile: boolean
  canSave: boolean
  onChange(text: string): void
  onSave(): void
  onCancel(): void
}) {
  const { t } = useI18n()
  const { settings } = usePitterSettings()
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <textarea
        autoFocus
        rows={2}
        aria-label={t('queue.edit')}
        className="question-text"
        value={p.edit.text}
        readOnly={p.edit.saving}
        // iOS는 16px보다 작은 칸을 누르면 화면을 키운다.
        style={{ fontSize: p.mobile ? 16 : 13 }}
        onChange={(e) => p.onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'Escape' && !p.edit.saving) p.onCancel()
          const action = chatEnter(e, settings.chatSendShortcut)
          if (!action || action === 'newline') return
          e.preventDefault()
          if (action !== 'head' && !e.repeat && p.canSave) p.onSave()
        }}
      />
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 4 }}>
        <Action mobile={p.mobile} disabled={p.edit.saving} onClick={p.onCancel}>
          {t('queue.cancel')}
        </Action>
        <Action mobile={p.mobile} primary disabled={!p.canSave} onClick={p.onSave}>
          {t('queue.save')}
        </Action>
      </div>
    </div>
  )
}

function Action(p: {
  mobile: boolean
  /** 데스크톱에서 단추 이름을 툴팁으로 쓰고, 필요하면 짧은 문구도 보인다. */
  icon?: ReactNode
  caption?: string
  primary?: boolean
  disabled?: boolean
  onClick(): void
  children: ReactNode
}) {
  const caption = !p.mobile ? p.caption : undefined
  const bare = !p.mobile && p.icon && typeof p.children === 'string' ? p.children : undefined
  return (
    <button
      disabled={p.disabled}
      onClick={p.onClick}
      aria-label={bare}
      title={bare}
      style={{
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        height: p.mobile ? 44 : 24,
        width: bare && !caption ? 24 : undefined,
        fontWeight: caption ? 500 : undefined,
        padding: caption ? '0 6px' : bare ? 0 : p.mobile ? '0 12px' : '0 8px',
        borderRadius: 8,
        fontSize: p.mobile ? 13.5 : 12,
        whiteSpace: 'nowrap',
        color: p.primary ? 'var(--chat-primary-text)' : 'var(--chat-muted)',
        background: p.primary ? 'var(--chat-primary)' : undefined,
        opacity: p.disabled ? 0.45 : 1,
      }}
    >
      {p.icon}
      {caption ?? (!bare && p.children)}
    </button>
  )
}
