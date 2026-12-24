import { ReplyPreview } from '../agent/ReplyPreview.js'
import { replyTarget, replyText, revealMessage, type ReplyTarget } from '../agent/reply.js'
import type { TerminalConversation } from '@pitter/protocol'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useCommandPicker } from '../agent/CommandPicker.js'
import { worktreeOf, type Pane, type PitterStore } from '../api/store.js'
import { AgentItems } from '../agent/AgentItems.js'
import { EngineMark, engineOf } from '../agent/EngineMark.js'
import { Transcript } from '../agent/Transcript.js'
import { useStick } from '../agent/use-stick.js'
import { useI18n } from '../i18n/index.js'
import { ArrowUp } from 'lucide-react'
import { TerminalIcon } from '../theme/icons.js'
import { sameTerminal as same, mergeTerminalPage } from './terminal-history.js'
import './terminal-chat.css'

/** 가려진 터미널은 계속 출력을 받는다. 대화 기록만 활성 탭에서 갱신한다. */
export function useTerminalChat(store: PitterStore, pane: Pane, active: boolean, offline: boolean) {
  const { hostId, terminalId } = pane
  const [target, setTarget] = useState<TerminalConversation | null>(null)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<TerminalConversation | null>(null)
  const [problem, setProblem] = useState<'changed' | 'readFailed' | null>(null)
  const [cursor, setCursor] = useState<{ source: string; beforeOffset: number }>()
  const [historyFailed, setHistoryFailed] = useState(false)
  const [revision, refresh] = useState(0)
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState('')
  const [reply, setReply] = useState<ReplyTarget>()
  const sendingRef = useRef(false)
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
            setTarget(result)
            setView(null)
            setDraft('')
            setReply(undefined)
            setFailed(false)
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
  }, [active, offline, store, hostId, terminalId, open, target, revision, cursor, requireNative])
  const quoted = /^\/\S/.test(draft.trim()) ? undefined : reply
  const text = replyText(draft, quoted, target ? engineOf(target.agent).name : '')
  const tooLong = text.length > 64000
  const blocked =
    tooLong || failed || offline || !active || !view || !!problem || sending || view.status === 'attention'
  const send = async () => {
    if (!target || !open || blocked || sendingRef.current || !draft.trim()) return false
    sendingRef.current = true
    setSending(true)
    setFailed(false)
    try {
      const result = await store.terminalChat(requestPane, {
        kind: 'send',
        binding: { sessionId: target.sessionId, incarnation: target.incarnation },
        text,
      })
      if (!same(target, result)) {
        setProblem('changed')
        return false
      }
      setDraft('')
      setReply((now) => (now === quoted ? undefined : now))
      refresh((n) => n + 1)
      return true
    } catch {
      setFailed(true)
      return false
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }
  const worktreeId =
    open && active && !offline && !problem
      ? (worktreeOf(store.get(), hostId, terminalId)?.worktreeId ?? pane.worktreeId)
      : undefined
  return {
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
    setDraft,
    reply,
    setReply,
    tooLong,
    send,
    sending,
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
      setOpen(!open)
      if (!open) {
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
  onReturn,
}: {
  chat: ReturnType<typeof useTerminalChat>
  mobile: boolean
  focus: boolean
  onReturn: () => void
}) {
  const { t } = useI18n()
  const scroller = useRef<HTMLDivElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const { target, open, view, draft, problem, history } = chat
  const picker = useCommandPicker(chat.picker, box, draft, chat.setDraft, !open || chat.sending)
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
  const saved = useRef<{ target: TerminalConversation; top: number } | null>(null)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!open || !view || !el || !saved.current) return
    if (same(saved.current.target, target)) {
      el.scrollTop = saved.current.top
      stick.onScroll()
    }
    saved.current = null
  }, [open, view, target, stick])
  useLayoutEffect(() => {
    if (open && focus) box.current?.focus()
  }, [open, focus])
  useLayoutEffect(() => {
    if (open) stick.settle()
  }, [open, stick, view])
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(window.innerHeight * 0.4, el.scrollHeight) + 'px'
  }, [draft, open])
  if (!target || (!open && chat.offline)) return null
  const label = t(open ? 'term.toTerminal' : 'term.toChat')
  const send = () =>
    void chat.send().then((ok) => {
      if (ok && target.commands?.some((c) => c.opensInTerminal && draft.trim() === '/' + c.name)) {
        const focused = box.current?.closest('.terminal-chat')?.contains(document.activeElement)
        chat.toggle()
        if (focused) requestAnimationFrame(onReturn)
      } else if (ok) {
        stick.follow()
        stick.settle()
      }
    })
  const name = engineOf(target.agent).name
  return (
    <>
      <button
        className="terminal-switch"
        type="button"
        title={label}
        aria-label={label}
        onClick={() => {
          const el = scroller.current
          if (open && view && el) {
            saved.current = el.scrollHeight - el.clientHeight - el.scrollTop > 4 ? { target, top: el.scrollTop } : null
          }
          chat.toggle()
          if (open) requestAnimationFrame(onReturn)
          else if (!same(saved.current?.target ?? null, target)) stick.follow()
        }}
      >
        {open ? (
          <TerminalIcon />
        ) : (
          <svg
            viewBox="0 0 24 24"
            width="16"
            height="16"
            stroke="currentColor"
            strokeWidth="2"
            fill="none"
            aria-hidden="true"
          >
            <path strokeLinejoin="round" d="M5 4h14q2 0 2 2v10q0 2-2 2H9l-6 4V6q0-2 2-2Z" />
          </svg>
        )}
      </button>
      {open && (
        <section className="chat terminal-chat" aria-label={name}>
          <Transcript
            reply={(item) => {
              chat.setReply(replyTarget(item))
              box.current?.focus()
            }}
            items={view?.items ?? []}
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
                paged={!!view.source}
                items={view.items ?? []}
                working={view.status === 'working'}
                mobile={mobile}
                offline
                onApprove={() => {}}
                onAnswer={async () => 'unsupported'}
              />
            )}
            {!view && !problem && !chat.offline && <div role="status">{t('agent.connecting')}</div>}
          </Transcript>
          <div className="terminal-compose">
            {chat.offline ? (
              <div role="status">{t('term.reconnecting')}</div>
            ) : problem ? (
              <div role="alert">{t(problem === 'changed' ? 'term.changed' : 'term.readFailed')}</div>
            ) : chat.failed ? (
              <div role="alert">{t('term.sendFailed')}</div>
            ) : view?.status === 'attention' ? (
              <div role="status">{t('term.attention')}</div>
            ) : null}
            {chat.tooLong && <div role="alert">{t('agent.quoteLimit')}</div>}
            <div data-composer data-desktop={mobile ? undefined : true}>
              {picker.menu}
              {chat.reply && (
                <ReplyPreview
                  reply={chat.reply}
                  agentName={name}
                  onReveal={(id) => revealMessage(scroller.current, id)}
                  onCancel={() => {
                    chat.setReply(undefined)
                    box.current?.focus()
                  }}
                />
              )}
              <textarea
                ref={box}
                {...picker.aria}
                onBlur={picker.dismiss}
                onSelect={(e) => picker.update(e.currentTarget)}
                onCompositionStart={picker.dismiss}
                onCompositionEnd={(e) => picker.update(e.currentTarget)}
                rows={1}
                aria-label={t('agent.placeholder', { agent: name })}
                placeholder={
                  chat.picker.worktreeId && (target.agent === 'codex' || target.agent === 'claude')
                    ? t('agent.fullPlaceholder')
                    : t('agent.placeholder', { agent: name })
                }
                value={draft}
                maxLength={64000}
                readOnly={chat.sending}
                onChange={(e) => {
                  chat.setDraft(e.target.value)
                  picker.update(e.currentTarget)
                }}
                onKeyDown={(e) => {
                  if (
                    e.nativeEvent.isComposing ||
                    e.keyCode === 229 ||
                    picker.key(e) ||
                    e.key !== 'Enter' ||
                    e.shiftKey
                  )
                    return
                  e.preventDefault()
                  send()
                }}
              />
              <div>
                <EngineMark agent={target.agent} size={16} />
                {name}
                <button
                  type="button"
                  aria-label={t('agent.send')}
                  disabled={chat.blocked || !draft.trim()}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={send}
                >
                  <ArrowUp size={16} />
                </button>
              </div>
            </div>
          </div>
        </section>
      )}
    </>
  )
}
