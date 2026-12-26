import { TurnActivity } from '../agent/ChatProgress.js'
import { ChatFiles } from '../agent/ChatFiles.js'
import { ModelMenu } from '../agent/ModelMenu.js'
import { Popover, popButton } from '../agent/Popover.js'
import { appendQuote, Composer, type ComposerHandle } from '../agent/Composer.js'
import { revealMessage } from '../agent/reply.js'
import { useCallback, useMemo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AgentItems, type VisualSource } from '../agent/AgentItems.js'
import { engineOf } from '../agent/EngineMark.js'
import { Transcript } from '../agent/Transcript.js'
import type { Navigation } from '../agent/VirtualRows.js'
import { useStick } from '../agent/use-stick.js'
import { useI18n } from '../i18n/index.js'
import { MessagesSquare, SquareTerminal } from 'lucide-react'
import { sameTerminal as same, commandRows } from './terminal-history.js'
import './terminal-chat.css'

import { useTerminalChat } from './use-terminal-chat.js'
export { useTerminalChat }

type Chat = ReturnType<typeof useTerminalChat>

function ChatNotice({ chat }: { chat: Chat }) {
  const { t } = useI18n()
  const { view, problem } = chat
  return chat.offline ? (
    <div role="status">{t('term.reconnecting')}</div>
  ) : problem ? (
    <div role="alert">{t(problem === 'changed' ? 'term.changed' : 'term.readFailed')}</div>
  ) : chat.stopState === 'unknown' ? (
    <div role="alert">{t('term.stopUnknown')}</div>
  ) : chat.stopState ? (
    <div role="status">{t('term.stopping')}</div>
  ) : chat.confirming ? (
    <div role="status">{t('term.confirmSubmit')}</div>
  ) : chat.failed ? (
    <div role="alert">{t(chat.failed === 'upload' ? 'term.uploadFailed' : 'term.sendFailed')}</div>
  ) : chat.checking ? (
    <div role="status">{t('term.checkModel')}</div>
  ) : view?.status === 'attention' ? (
    <div role="status">{t('term.attention')}</div>
  ) : null
}

export function TerminalChat({
  chat,
  mobile,
  focus,
}: {
  chat: ReturnType<typeof useTerminalChat>
  mobile: boolean
  focus: boolean
}) {
  const { t } = useI18n()
  const scroller = useRef<HTMLDivElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const box = useRef<ComposerHandle>(null)
  const { target, open, view, draft, problem, hostId, terminalImage } = chat
  const commands = same(target, chat.memory.sentCommands?.identity) ? chat.memory.sentCommands?.items : undefined
  const visible = chat.visible
  const projected = useMemo(
    () => commandRows(view?.items ?? [], commands, t, visible),
    [view?.items, commands, t, visible],
  )
  const history = projected.atClearBoundary ? undefined : chat.history
  const visuals = useMemo<VisualSource>(
    () => ({
      scroller,
      image: (key, index, signal) => terminalImage(hostId, key, index, signal),
      viewImage: (gallery) => box.current?.view(gallery),
    }),
    [hostId, terminalImage],
  )
  const [option, setOption] = useState<'model' | 'permissions' | null>(null)
  const { claude, models } = chat
  const earlier = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const root = scroller.current
    const button = earlier.current
    if (
      !open ||
      !focus ||
      !button ||
      !root ||
      problem ||
      chat.offline ||
      history?.state !== 'ready' ||
      typeof IntersectionObserver === 'undefined'
    )
      return
    let live = true
    const observer = new IntersectionObserver(
      (entries) => {
        if (
          live &&
          entries.at(-1)?.isIntersecting &&
          root.clientHeight &&
          root.scrollHeight - root.clientHeight - root.scrollTop > 4
        )
          history.load()
      },
      { root, rootMargin: '600px 0px 0px 0px' },
    )
    observer.observe(button)
    return () => {
      live = false
      observer.disconnect()
    }
  }, [open, focus, problem, chat.offline, history])
  const stick = useStick(scroller, log, open)
  const navigation = useRef<Navigation | null>(null)
  const { memory } = chat
  const source = view?.source
  const ready = open && !!view
  const remember = useCallback(() => {
    const el = scroller.current
    if (!target || !el?.clientHeight) return
    const top = el.scrollTop
    if (el.scrollHeight - el.clientHeight - top <= 4) {
      memory.saveReading()
      return
    }
    // Keeps only the ID and position instead of the text, so the same message lands at the same height even if earlier history changes.
    const edge = el.getBoundingClientRect().top
    const item = Array.from(el.querySelectorAll<HTMLElement>('[data-message-id]')).find(
      (node) => node.getBoundingClientRect().bottom > edge,
    )
    const { sessionId, incarnation, agent } = target
    memory.saveReading({
      identity: { sessionId, incarnation, agent },
      source,
      top,
      ...(item?.dataset.messageId
        ? { row: { id: item.dataset.messageId, offset: item.getBoundingClientRect().top - edge } }
        : {}),
    })
  }, [memory, target, source])
  const { restore, follow } = stick
  useLayoutEffect(() => {
    const el = scroller.current
    if (!ready || !target || !el) return
    const saved = memory.reading
    memory.saveReading()
    if (saved && same(saved.identity, target) && saved.source === source) {
      const row = saved.row
      const item =
        row &&
        Array.from(el.querySelectorAll<HTMLElement>('[data-message-id]')).find(
          (node) => node.dataset.messageId === row.id,
        )
      const start = item
        ? item.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
        : row && navigation.current?.offsetOf(row.id)
      const top = row && start !== undefined ? start - row.offset : saved.top
      restore(top)
      // In development mode, remounting the virtual list overwrites the initial position before the first scroll event.
      if (navigation.current)
        queueMicrotask(() => {
          if (scroller.current === el && el.scrollTop === 0) restore(top)
        })
    } else follow()
    return remember
  }, [memory, ready, target, source, restore, follow, remember])
  useLayoutEffect(() => {
    if (open && focus) box.current?.focus()
  }, [open, focus])
  useLayoutEffect(() => {
    if (open) stick.settle()
  }, [open, stick, view])
  const { setText: appendToDraft } = draft
  const switchButton = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!target || (!open && chat.offline)) return
    const action = {
      open,
      identity: target,
      disabled: chat.sending || chat.offline,
      run: () => switchButton.current?.click(),
      addQuote: (quote: string) => {
        appendToDraft((now) => appendQuote(now, quote))
        if (!open) switchButton.current?.click()
        else box.current?.focus()
      },
    }
    return chat.memory.registerSwitch(action)
  }, [target, open, chat.offline, chat.sending, chat.memory, appendToDraft])
  if (!target || (!open && chat.offline)) return null
  const label = t(open ? 'term.toTerminal' : 'term.toChat')
  const send = (text: string, files: File[]) =>
    chat.send(text, files, true).then((ok) => {
      if (ok && !files.length && target.commands?.some((c) => c.opensInTerminal && text.trim() === '/' + c.name)) {
        draft.setText('')
        chat.toggle()
      } else if (ok) {
        stick.follow()
        stick.settle()
      }
      return ok
    })
  const name = engineOf(target.agent).name
  const supports = (key: 'model' | 'permissions') =>
    target.commands?.some((c) => c.name === key && c.opensInTerminal) ?? false
  const pick = async (key: 'model' | 'effort', value: string) => {
    if (!view || view.status !== 'idle' || chat.blocked || !claude) return
    setOption(null)
    if (view[key] === value) return
    await chat.send('/' + key + ' ' + value, [])
    box.current?.focus()
  }
  const menu = (key: 'model' | 'permissions') =>
    key === 'model' &&
    option === 'model' &&
    claude &&
    chat.worktreeId &&
    models?.length !== 0 &&
    !chat.blocked &&
    view?.status === 'idle' ? (
      <ModelMenu
        terminal
        agent="claude"
        models={models}
        current={view}
        onPick={pick}
        onDismiss={() => setOption(null)}
      />
    ) : option === key && supports(key) ? (
      <Popover
        label={t(key === 'model' ? 'agent.model' : 'agent.permissions')}
        width="min(248px, 100%)"
        align={key === 'model' ? 'right' : 'left'}
        onDismiss={() => setOption(null)}
      >
        <div style={{ padding: '6px 8px', fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.5 }}>
          {t(target.agent === 'codex' ? 'term.typeOption' : 'term.pasteOption')}
        </div>
        <button
          className="row"
          style={{ ...popButton, width: '100%' }}
          disabled={chat.blocked || view?.status !== 'idle'}
          onClick={async () => {
            setOption(null)
            if (await chat.send('/' + key, [])) {
              chat.toggle()
            }
          }}
        >
          {t('term.openOption', { command: '/' + key })}
        </button>
      </Popover>
    ) : null
  const composer = () => (
    <Composer
      ref={box}
      {...chat.picker}
      terminalDraft={draft}
      recallItems={projected.recall}
      agentName={name}
      working={view?.status === 'working'}
      escapeStops={focus}
      busy={chat.blocked}
      onReveal={(id) => {
        if (navigation.current) navigation.current.jump(id)
        else revealMessage(scroller.current, id)
      }}
      compact={mobile}
      voice={chat.voice}
      fixedModel={!supports('model')}
      terminalPermissions={supports('permissions')}
      modelLabel={models?.find((m) => m.id === view?.model)?.label ?? view?.model ?? name}
      {...(view?.effort ? { effortLabel: view.effort } : {})}
      modelMenu={menu('model')}
      permissionMenu={menu('permissions')}
      onModelClick={() => setOption(option === 'model' ? null : 'model')}
      onPermissionClick={() => setOption(option === 'permissions' ? null : 'permissions')}
      onSend={send}
      onStop={chat.stop}
    />
  )
  const historyButton = () => (
    <>
      {history && (
        <button
          ref={earlier}
          type="button"
          className="history-load"
          disabled={!!problem || chat.offline || history.state === 'loading'}
          onClick={history.load}
        >
          {t(
            history.state === 'failed'
              ? 'agent.olderFailed'
              : history.state === 'loading'
                ? 'agent.olderLoading'
                : 'agent.older',
          )}
        </button>
      )}
      {view?.limited && <small>{t('term.limited')}</small>}
    </>
  )
  const activity = () => (
    <>
      {view &&
        chat.active &&
        !chat.offline &&
        !problem &&
        !chat.failed &&
        !chat.confirming &&
        view.status !== 'attention' && (
          <TurnActivity
            agent={target.agent}
            items={projected.items}
            sending={visible.length > 0}
            working={view.status === 'working'}
          />
        )}
      {!view && !problem && !chat.offline && <div role="status">{t('agent.connecting')}</div>}
    </>
  )
  return (
    <>
      <button
        ref={switchButton}
        data-mobile={mobile || undefined}
        className="terminal-switch"
        disabled={chat.sending}
        type="button"
        title={label}
        aria-label={label}
        onClick={(event) => {
          // WebKit does not move focus when a button is clicked, so this pane is selected first.
          if (!mobile) event.currentTarget.focus({ preventScroll: true })
          setOption(null)
          if (ready) remember()
          chat.toggle()
        }}
      >
        {open ? (
          <SquareTerminal aria-hidden size={mobile ? 18 : 12} />
        ) : (
          <MessagesSquare aria-hidden size={mobile ? 18 : 12} />
        )}
      </button>
      {open && (
        <section className="chat terminal-chat" aria-label={name}>
          <ChatFiles store={chat.store} hostId={hostId} worktreeId={chat.worktreeId}>
            <Transcript
              navigationRef={navigation}
              reply={(item) => {
                box.current?.reply(item)
              }}
              items={projected.items}
              scroller={scroller}
              log={log}
              stick={stick}
              mobile={mobile}
            >
              {historyButton()}
              {view && (
                <AgentItems
                  visuals={visuals}
                  paged={!!view.source}
                  items={projected.items}
                  working={view.status === 'working'}
                  mobile={mobile}
                  offline
                  onApprove={() => {}}
                  onAnswer={async () => 'unsupported'}
                />
              )}
              {activity()}
            </Transcript>
          </ChatFiles>
          <div className="terminal-compose">
            <ChatNotice chat={chat} />
            {composer()}
          </div>
        </section>
      )}
    </>
  )
}
