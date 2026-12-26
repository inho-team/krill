import { isOrcaTerminal } from '../api/terminal-id.js'
import { ApiFailure } from '../api/client.js'
import { useClaudeModels, useModelConfirmation } from './claude-options.js'
import { useComposerDraft } from '../agent/Composer.js'
import type { TerminalConversation } from '@pitter/protocol'
import { useMemo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { worktreeOf, type Pane, type PitterStore } from '../api/store.js'
import { sameTerminal as same, mergeTerminalPage } from './terminal-history.js'
import { deliveryRows } from './terminal-delivery.js'

type Memory = ReturnType<PitterStore['terminalMemory']>
function prepareEcho(
  memory: Memory,
  target: TerminalConversation,
  view: TerminalConversation | null,
  text: string,
  files: File[],
  fromComposer: boolean,
  sentAt: number,
) {
  const token = text.split(/\s/, 1)[0]
  const command = !files.length && (!fromComposer || target.commands?.some((c) => token === '/' + c.name))
  const after = view?.items?.at(-1)
  const echo =
    fromComposer &&
    !command &&
    (files.length || (!text.startsWith('/') && !(target.agent === 'codex' && text.startsWith('$'))))
      ? memory.delivery.add(target, after, text, files, sentAt)
      : undefined
  const modelChange = target.agent === 'claude' && !files.length && /^\/model\s+\S+$/.test(text.trim())
  return { echo, command, token, after, modelChange }
}

function useChatOptions(
  store: PitterStore,
  pane: Pane,
  target: TerminalConversation | null,
  view: TerminalConversation | null,
  enabled: boolean,
) {
  const { hostId, terminalId } = pane
  const { checking, observeModel } = useModelConfirmation(
    store,
    hostId,
    terminalId,
    enabled ? target?.sessionId : undefined,
    view?.model,
  )
  const worktreeId = enabled ? (worktreeOf(store.get(), hostId, terminalId)?.worktreeId ?? pane.worktreeId) : undefined
  const claude = target?.agent === 'claude' && !!target.commands?.some((c) => c.name === 'model' && c.opensInTerminal)
  const models = useClaudeModels(store, hostId, claude ? worktreeId : undefined)
  return {
    checking,
    observeModel,
    claude,
    models,
    worktreeId,
    picker: {
      agent: target?.agent ?? '',
      ...(enabled && target?.commands ? { builtins: target.commands } : {}),
      hostId,
      ...(worktreeId ? { worktreeId, files: store.client.files, skills: store.workspaceSkills } : {}),
    },
  }
}

function canSubmit(
  view: TerminalConversation | null,
  failed: false | 'upload' | 'delivery',
  active: boolean,
  offline: boolean,
  sending: boolean,
  checking: boolean,
) {
  return active && !offline && !sending && !checking && !!view && view.status !== 'attention' && failed !== 'delivery'
}

function useStopState(open: boolean, view: TerminalConversation | null) {
  const [stopState, setStopState] = useState<'pending' | 'waiting' | 'unknown'>()
  // Tells confirmation that Esc was delivered apart from the work actually ending. Uncertain input is not repeated automatically.
  if (stopState && stopState !== 'pending' && (!open || view?.status !== 'working')) setStopState(undefined)
  useEffect(() => {
    if (stopState !== 'waiting') return
    const timer = setTimeout(() => setStopState('unknown'), 5000)
    return () => clearTimeout(timer)
  }, [stopState])
  return [stopState, setStopState] as const
}

/** A hidden terminal keeps receiving output. Only the conversation history updates just in the active tab. */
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
  const [stopState, setStopState] = useStopState(open, view)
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
  // Keeps the original confirmation deadline even after switching tabs or reopening the pane on a phone.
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
    if (offline || !active || !isOrcaTerminal(terminalId)) return
    let cancelled = false
    let recent = ''
    let timer: ReturnType<typeof setTimeout>
    let checked = 0
    const updatePage = (result: TerminalConversation | null, at: number) => {
      if (!result || !same(result, target)) {
        setProblem('changed')
        return false
      }
      if (!cursor && at !== received.current) {
        return true
      }
      if (cursor && (cursor.source !== result.source || (result.beforeOffset ?? 0) >= cursor.beforeOffset))
        throw new Error()
      // Periodic updates do not serialize the whole loaded history again.
      const snapshot = cursor ? '' : JSON.stringify(result)
      if (cursor || live.current || recent !== snapshot) {
        recent = snapshot
        setView((prev) => mergeTerminalPage(prev, result, !!cursor))
      }
      if (cursor) {
        setCursor(undefined)
        setHistoryFailed(false)
        return false
      }
      setProblem(null)
      return true
    }
    const restoreTarget = (result: TerminalConversation | null) => {
      // For a newly opened pane, carries over only the draft and view of the same run confirmed by the server.
      if (result && pane.chat && !same(result, pane.chat)) store.setPaneChat({ hostId, terminalId }, undefined)
      const saved = same(result, memory.draft?.identity) ? memory.draft : undefined
      setTarget(result)
      setView(null)
      setPrompt({ text: saved?.text ?? '', marks: [], recalled: saved?.recalled })
      setFiles(saved?.files ?? [])
      setReply(saved?.reply)
      if (result && !same(result, memory.uncertain)) memory.markUncertain()
      setFailed(same(result, memory.uncertain) ? 'delivery' : false)
    }
    const readPage = () =>
      store.terminalChat(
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
    const needsRead = () => !document.hidden && (cursor || !live.current || Date.now() - checked >= 15000)
    const poll = async () => {
      // The draft can be reopened only after a request sent while viewing another pane has finished.
      if (!open && memory.pending) {
        await memory.pending
        if (cancelled) return
      }
      if (needsRead()) {
        checked = Date.now()
        const at = received.current
        try {
          const result = await readPage()
          if (cancelled) return
          if (open) {
            if (!updatePage(result, at)) return
          } else if (!same(result, target) && (result || target)) {
            restoreTarget(result)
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
  const { checking, observeModel, claude, models, worktreeId, picker } = useChatOptions(
    store,
    pane,
    target,
    view,
    open && active && !offline && !problem,
  )
  const blocked = !!stopState || !!hold || !!problem || !canSubmit(view, failed, active, offline, sending, checking)
  const stop = async () => {
    if (!target || !open || blocked || memory.pending || view?.status !== 'working') return
    const done = memory.beginSend()
    const { sessionId, incarnation, agent } = target
    setStopState('pending')
    try {
      const result = await store.terminalChat(requestPane, { kind: 'stop', binding: { sessionId, incarnation }, agent })
      if (!same(target, result)) {
        setProblem('changed')
        setStopState(undefined)
        return
      }
      if (result?.status === 'working') memory.delivery.clear(target)
      setStopState('waiting')
    } catch {
      setStopState('unknown')
    } finally {
      done()
      refresh((n) => n + 1)
    }
  }
  const send = async (text: string, files: File[], fromComposer = false) => {
    if (!target || !open || blocked || memory.pending || (!text.trim() && !files.length)) return false
    const sentAt = Date.now()
    const outgoing = fromComposer ? memory.draft : undefined
    const done = memory.beginSend()
    const { echo, command, token, after, modelChange } = prepareEcho(
      memory,
      target,
      view,
      text,
      files,
      fromComposer,
      sentAt,
    )
    setSending(true)
    setFailed(false)
    const finish = modelChange ? observeModel(() => store.setPaneChat(requestPane, undefined)) : undefined
    const accept = () => {
      // Commands handled directly by the TUI may not remain in the conversation.
      if (command) {
        memory.rememberCommand(target, text.trim(), sentAt, after?.id)
        if (token === '/clear') memory.delivery.clear(target)
      }
      if (outgoing && outgoing === memory.draft) memory.saveDraft()
      refresh((n) => n + 1)
    }
    let requested = false
    let accepted = false
    let waiting = false
    const reject = (error: unknown) => {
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
    }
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
      accept()
      return true
    } catch (error) {
      return reject(error)
    } finally {
      if (!accepted && !waiting && echo) memory.delivery.cancel(echo)
      finish?.(accepted)
      done()
      setSending(false)
    }
  }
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
    picker,
    target,
    open,
    view,
    problem,
    offline,
    draft,
    voice: { speech: store.client.speech, hostId, worktreeId },
    send,
    stop,
    stopState,
    sending: sending || stopState === 'pending',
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
