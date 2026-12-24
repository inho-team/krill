import { TurnActivity } from '../agent/ChatProgress.js'
import { ApiFailure } from '../api/client.js'
import { ChatFiles } from '../agent/ChatFiles.js'
import { ModelMenu } from '../agent/ModelMenu.js'
import { useClaudeModels, useModelConfirmation } from './claude-options.js'
import { Popover, popButton } from '../agent/Popover.js'
import { appendQuote, Composer, useComposerDraft, type ComposerHandle } from '../agent/Composer.js'
import { revealMessage } from '../agent/reply.js'
import type { TerminalConversation } from '@pitter/protocol'
import { useCallback, useMemo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { worktreeOf, type Pane, type PitterStore } from '../api/store.js'
import { AgentItems, type VisualSource } from '../agent/AgentItems.js'
import { engineOf } from '../agent/EngineMark.js'
import { Transcript } from '../agent/Transcript.js'
import type { Navigation } from '../agent/VirtualRows.js'
import { useStick } from '../agent/use-stick.js'
import { useI18n } from '../i18n/index.js'
import { MessagesSquare, SquareTerminal } from 'lucide-react'
import { sameTerminal as same, mergeTerminalPage, commandRows } from './terminal-history.js'
import { deliveryRows } from './terminal-delivery.js'
import './terminal-chat.css'

/** 가려진 터미널은 계속 출력을 받는다. 대화 기록만 활성 탭에서 갱신한다. */
export function useTerminalChat(store: PitterStore, pane: Pane, active: boolean, offline: boolean) {
  const { hostId, terminalId } = pane
  const [target, setTarget] = useState<TerminalConversation | null>(null)
  const memory = store.terminalMemory(pane)
  const open = same(pane.chat, target)
  const [view, setView] = useState<TerminalConversation | null>(null)
  const [problem, setProblem] = useState<'changed' | 'readFailed' | null>(null)
  const [cursor, setCursor] = useState<{ source: string; beforeOffset: number }>()
  const [historyFailed, setHistoryFailed] = useState(false)
  const [revision, refresh] = useState(0)
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState<false | 'upload' | 'delivery'>(false)
  const draft = useComposerDraft()
  const { setPrompt, setFiles, setReply } = draft
  useLayoutEffect(() => {
    if (!target) return
    if (!draft.text && !draft.files.length && !draft.reply) {
      memory.saveDraft()
      return
    }
    const { sessionId, incarnation, agent } = target
    memory.saveDraft({
      identity: { sessionId, incarnation, agent },
      text: draft.text,
      recalled: draft.prompt.recalled,
      files: draft.files,
      reply: draft.reply,
    })
  }, [memory, target, draft.text, draft.prompt.recalled, draft.files, draft.reply])
  const delivery = memory.delivery
  const entries = delivery.read(target)
  const { visible, keep, confirmed } = useMemo(() => deliveryRows(entries, view?.items ?? []), [entries, view?.items])
  useLayoutEffect(() => {
    delivery.settle(entries, keep, confirmed)
  }, [delivery, entries, keep, confirmed])
  const hold = same(target, memory.hold?.identity) ? memory.hold : undefined
  // 탭을 바꾸거나 휴대폰에서 칸을 다시 열어도 최초 확인 기한을 유지한다.
  useEffect(() => {
    if (!hold) return
    const matched = delivery.sawSubmission(hold.id)
    const timer = setTimeout(
      () => {
        if (!memory.finishSubmit(hold, matched)) return
        if (!matched) {
          setFailed('delivery')
          return
        }
        const original = hold.draft
        const current = memory.draft
        if (
          original &&
          current &&
          same(original.identity, current.identity) &&
          original.text === current.text &&
          original.files === current.files &&
          original.reply === current.reply
        ) {
          setPrompt({ text: '', marks: [] })
          setFiles([])
          setReply(undefined)
        }
        refresh((n) => n + 1)
      },
      matched ? 0 : Math.max(0, hold.deadline - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [hold, delivery, confirmed, memory, setFiles, setPrompt, setReply])
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const source = view?.source
  const requireNative = !!source
  const live = useRef(false)
  const received = useRef(0)
  const changed = problem === 'changed'
  useEffect(() => {
    if (!open || !source || !target || !active || offline || changed) return
    let cancelled = false
    let unsubscribe: (() => void) | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    const start = () => {
      if (cancelled || document.hidden) return
      unsubscribe = store.watchTerminalChat(
        { hostId, terminalId },
        { sessionId: target.sessionId, incarnation: target.incarnation },
        source,
        (page, replace) => {
          if (cancelled) return
          if (!page || !same(target, page) || page.source !== source) {
            live.current = false
            unsubscribe?.()
            retry = setTimeout(start, 15000)
            refresh((n) => n + 1)
            return
          }
          live.current = true
          received.current++
          if (replace) {
            setCursor(undefined)
            setHistoryFailed(false)
          }
          setView((prev) => (replace ? page : mergeTerminalPage(prev, page, false)))
          setProblem(null)
        },
      )
    }
    const stop = () => {
      clearTimeout(retry)
      unsubscribe?.()
      unsubscribe = undefined
      live.current = false
    }
    const visibility = () => {
      stop()
      start()
    }
    document.addEventListener('visibilitychange', visibility)
    start()
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', visibility)
      stop()
    }
  }, [open, source, target, active, offline, changed, store, hostId, terminalId])
  const requestPane = { hostId, terminalId }
  useEffect(() => {
    if (offline || !active || terminalId.startsWith('krill:')) return
    let cancelled = false
    let recent = ''
    let timer: ReturnType<typeof setTimeout>
    let checked = 0
    const poll = async () => {
      // 다른 칸을 보는 동안 보낸 요청이 끝나야 초안을 다시 열 수 있다.
      if (!open && memory.pending) {
        await memory.pending
        if (cancelled) return
      }
      if (!document.hidden && (cursor || !live.current || Date.now() - checked >= 15000)) {
        checked = Date.now()
        const at = received.current
        try {
          const result = await store.terminalChat(
            { hostId, terminalId },
            open && target
              ? {
                  kind: 'read',
                  cursor,
                  requireNative,
                  binding: { sessionId: target.sessionId, incarnation: target.incarnation },
                }
              : { kind: 'probe' },
          )
          if (cancelled) return
          if (open) {
            if (!result || !same(result, target)) {
              setProblem('changed')
              return
            }
            if (!cursor && at !== received.current) {
              timer = setTimeout(poll, 2200)
              return
            }
            if (cursor && (cursor.source !== result.source || (result.beforeOffset ?? 0) >= cursor.beforeOffset))
              throw new Error()
            // 주기적인 갱신에서는 이미 불러온 전체 기록을 다시 직렬화하지 않는다.
            const snapshot = cursor ? '' : JSON.stringify(result)
            if (cursor || live.current || recent !== snapshot) {
              recent = snapshot
              setView((prev) => mergeTerminalPage(prev, result, !!cursor))
            }
            if (cursor) {
              setCursor(undefined)
              setHistoryFailed(false)
              return
            }
            setProblem(null)
          } else if (!same(result, target) && (result || target)) {
            // 새로 열린 칸이면 서버가 확인한 같은 실행의 초안과 보기만 이어 간다.
            if (result && pane.chat && !same(result, pane.chat)) store.setPaneChat({ hostId, terminalId }, undefined)
            const saved = same(result, memory.draft?.identity) ? memory.draft : undefined
            setTarget(result)
            setView(null)
            setPrompt({ text: saved?.text ?? '', marks: [], recalled: saved?.recalled })
            setFiles(saved?.files ?? [])
            setReply(saved?.reply)
            if (result && !same(result, memory.uncertain)) memory.markUncertain()
            setFailed(same(result, memory.uncertain) ? 'delivery' : false)
            return
          }
        } catch {
          if (cancelled) return
          if (cursor) {
            setCursor(undefined)
            setHistoryFailed(true)
            return
          }
          if (open && at === received.current) setProblem('readFailed')
        }
      }
      if (!cancelled) timer = setTimeout(poll, open ? 2200 : 15000)
    }
    timer = setTimeout(poll, 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [
    active,
    offline,
    store,
    hostId,
    terminalId,
    open,
    target,
    revision,
    cursor,
    requireNative,
    pane.chat,
    memory,
    setPrompt,
    setFiles,
    setReply,
  ])
  const { checking, observeModel } = useModelConfirmation(
    store,
    hostId,
    terminalId,
    open && active && !offline && !problem ? target?.sessionId : undefined,
    view?.model,
  )
  const blocked =
    !!hold ||
    checking ||
    failed === 'delivery' ||
    offline ||
    !active ||
    !view ||
    !!problem ||
    sending ||
    view.status === 'attention'
  const send = async (text: string, files: File[], fromComposer = false) => {
    if (!target || !open || blocked || memory.pending || (!text.trim() && !files.length)) return false
    const sentAt = Date.now()
    const outgoing = fromComposer ? memory.draft : undefined
    const done = memory.beginSend()
    const token = text.split(/\s/, 1)[0]
    const command = !files.length && (!fromComposer || target.commands?.some((c) => token === '/' + c.name))
    const after = view?.items?.at(-1)
    const echo =
      fromComposer &&
      !command &&
      (files.length || (!text.startsWith('/') && !(target.agent === 'codex' && text.startsWith('$'))))
        ? memory.delivery.add(target, after, text, files, sentAt)
        : undefined
    setSending(true)
    setFailed(false)
    const finish =
      target.agent === 'claude' && !files.length && /^\/model\s+\S+$/.test(text.trim())
        ? observeModel(() => store.setPaneChat(requestPane, undefined))
        : undefined
    let requested = false
    let accepted = false
    let waiting = false
    try {
      const ids = await Promise.all(files.map(async (file) => (await store.client.holdFile(file)).id))
      if (!mounted.current) return false
      requested = true
      const result = await store.terminalChat(requestPane, {
        ...(ids.length ? { files: ids } : {}),
        kind: 'send',
        binding: { sessionId: target.sessionId, incarnation: target.incarnation },
        text,
      })
      if (!same(target, result)) {
        setProblem('changed')
        return false
      }
      accepted = true
      // TUI가 직접 처리한 명령은 대화에 남지 않을 수 있다.
      if (command) {
        memory.rememberCommand(target, text.trim(), sentAt, after?.id)
        if (token === '/clear') memory.delivery.clear(target)
      }
      if (outgoing && outgoing === memory.draft) memory.saveDraft()
      refresh((n) => n + 1)
      return true
    } catch (error) {
      if (requested && echo && error instanceof ApiFailure && error.error.code === 'terminal_submit_unknown') {
        memory.waitForSubmit(target, echo, outgoing)
        waiting = true
        refresh((n) => n + 1)
        return false
      }
      if (requested) {
        const { sessionId, incarnation, agent } = target
        memory.markUncertain({ sessionId, incarnation, agent })
      }
      setFailed(requested ? 'delivery' : 'upload')
      return false
    } finally {
      if (!accepted && !waiting && echo) memory.delivery.cancel(echo)
      finish?.(accepted)
      done()
      setSending(false)
    }
  }
  const worktreeId =
    open && active && !offline && !problem
      ? (worktreeOf(store.get(), hostId, terminalId)?.worktreeId ?? pane.worktreeId)
      : undefined
  const claude = target?.agent === 'claude' && !!target.commands?.some((c) => c.name === 'model' && c.opensInTerminal)
  const models = useClaudeModels(store, hostId, claude ? worktreeId : undefined)
  return {
    hostId,
    active,
    store,
    terminalImage: store.client.terminalImage,
    memory,
    claude,
    models,
    worktreeId,
    checking,
    picker: {
      agent: target?.agent ?? '',
      ...(open && active && !offline && !problem && target?.commands ? { builtins: target.commands } : {}),
      hostId,
      ...(worktreeId ? { worktreeId, files: store.client.files, skills: store.workspaceSkills } : {}),
    },
    target,
    open,
    view,
    problem,
    offline,
    draft,
    voice: { speech: store.client.speech, hostId, worktreeId },
    send,
    sending,
    confirming: !!hold,
    visible,
    blocked,
    failed,
    history:
      view?.source && view.beforeOffset
        ? {
            state: cursor ? 'loading' : historyFailed ? 'failed' : 'ready',
            load: () => setCursor({ source: view.source!, beforeOffset: view.beforeOffset! }),
          }
        : undefined,
    toggle: () => {
      setCursor(undefined)
      setHistoryFailed(false)
      if (!target) return
      const { sessionId, incarnation, agent } = target
      store.setPaneChat(requestPane, open ? undefined : { sessionId, incarnation, agent })
      if (!open) {
        memory.markUncertain()
        setProblem(null)
        setView((prev) => (prev?.source ? prev : null))
        setFailed(false)
      }
    },
  }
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
    // 앞쪽 기록이 달라져도 같은 메시지가 같은 높이에 오도록 본문 대신 ID와 위치만 남긴다.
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
      // 개발 모드에서 가상 목록을 다시 연결하면 첫 스크롤 이벤트 전에 초기 위치를 덮어쓴다.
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
          // WebKit은 단추를 클릭해도 포커스를 옮기지 않으므로 이 칸을 먼저 선택한다.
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
            </Transcript>
          </ChatFiles>
          <div className="terminal-compose">
            {chat.offline ? (
              <div role="status">{t('term.reconnecting')}</div>
            ) : problem ? (
              <div role="alert">{t(problem === 'changed' ? 'term.changed' : 'term.readFailed')}</div>
            ) : chat.confirming ? (
              <div role="status">{t('term.confirmSubmit')}</div>
            ) : chat.failed ? (
              <div role="alert">{t(chat.failed === 'upload' ? 'term.uploadFailed' : 'term.sendFailed')}</div>
            ) : chat.checking ? (
              <div role="status">{t('term.checkModel')}</div>
            ) : view?.status === 'attention' ? (
              <div role="status">{t('term.attention')}</div>
            ) : null}
            <Composer
              ref={box}
              {...chat.picker}
              terminalDraft={draft}
              recallItems={projected.recall}
              agentName={name}
              working={false}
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
              onStop={() => {}}
            />
          </div>
        </section>
      )}
    </>
  )
}
