import { ModelMenu } from '../agent/ModelMenu.js'
import { useClaudeModels, useModelConfirmation } from './claude-options.js'
import { Popover, popButton } from '../agent/Popover.js'
import { Composer, useComposerDraft, type ComposerHandle } from '../agent/Composer.js'
import { revealMessage } from '../agent/reply.js'
import type { TerminalConversation } from '@pitter/protocol'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { worktreeOf, type Pane, type PitterStore } from '../api/store.js'
import { AgentItems } from '../agent/AgentItems.js'
import { engineOf } from '../agent/EngineMark.js'
import { Transcript } from '../agent/Transcript.js'
import { useStick } from '../agent/use-stick.js'
import { useI18n } from '../i18n/index.js'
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
  const [failed, setFailed] = useState<false | 'upload' | 'delivery'>(false)
  const draft = useComposerDraft()
  const { setText, setFiles, setReply } = draft
  const sendingRef = useRef(false)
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
            setText('')
            setFiles([])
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
    setText,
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
    checking ||
    failed === 'delivery' ||
    offline ||
    !active ||
    !view ||
    !!problem ||
    sending ||
    view.status === 'attention'
  const send = async (text: string, files: File[]) => {
    if (!target || !open || blocked || sendingRef.current || (!text.trim() && !files.length)) return false
    sendingRef.current = true
    setSending(true)
    setFailed(false)
    const finish =
      target.agent === 'claude' && !files.length && /^\/model\s+\S+$/.test(text.trim())
        ? observeModel(() => setOpen(false))
        : undefined
    let requested = false
    let accepted = false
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
      refresh((n) => n + 1)
      return true
    } catch {
      setFailed(requested ? 'delivery' : 'upload')
      return false
    } finally {
      finish?.(accepted)
      sendingRef.current = false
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
  const box = useRef<ComposerHandle>(null)
  const { target, open, view, draft, problem, history } = chat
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
  if (!target || (!open && chat.offline)) return null
  const label = t(open ? 'term.toTerminal' : 'term.toChat')
  const send = (text: string, files: File[]) =>
    chat.send(text, files).then((ok) => {
      if (ok && !files.length && target.commands?.some((c) => c.opensInTerminal && text.trim() === '/' + c.name)) {
        const focused = scroller.current?.closest('.terminal-chat')?.contains(document.activeElement)
        draft.setText('')
        chat.toggle()
        if (focused) requestAnimationFrame(onReturn)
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
              requestAnimationFrame(onReturn)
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
        className="terminal-switch"
        disabled={chat.sending}
        type="button"
        title={label}
        aria-label={label}
        onClick={() => {
          setOption(null)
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
              box.current?.reply(item)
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
              agentName={name}
              working={false}
              busy={chat.blocked}
              onReveal={(id) => revealMessage(scroller.current, id)}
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
