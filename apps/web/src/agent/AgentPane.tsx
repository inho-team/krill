import { PreviewScope } from './LinkPreview.js'
import { useTurnReview } from './use-turn-review.js'
import type { AgentSession } from '../api/store.js'
import { ChatFiles } from './ChatFiles.js'
import { revealMessage } from './reply.js'
import type { Navigation } from './VirtualRows.js'
import { PendingPrompts } from './PendingPrompts.js'
import { useDockFit } from './use-dock-fit.js'
import { TurnActivity, useChatVisible, useNewMessages } from './ChatProgress.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { ToolOutputContext } from './ToolLines.js'
import { Transcript } from './Transcript.js'
import {
  callTargets,
  visibleRequest,
  type AgentItem,
  type AgentAnswer,
  type AgentModel,
  type PermissionMode,
} from '@pitter/protocol'
import { useEffectEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { usePitter, type AgentTab, type AgentView, type PitterStore } from '../api/store.js'
import { ChatComputer } from '../computer/ChatComputer.js'
import { useI18n } from '../i18n/index.js'
import { AgentItems, type VisualSource } from './AgentItems.js'
import { assistantName } from './Assistant.js'
import { Composer, type ComposerHandle } from './Composer.js'
import { engineOf } from './EngineMark.js'
import { ModelMenu } from './ModelMenu.js'
import { PermissionMenu } from './PermissionMenu.js'
import { canSendHead } from './queue-send.js'
import { QueueList } from './QueueList.js'
import { useStick } from './use-stick.js'

const emptyView: AgentView = { items: [], working: false }

/** Agent tab body (01-design-mockup section 4.2): a centered 736 conversation list plus the composer. */
export function AgentPane({
  store,
  tab,
  active,
  mobile = false,
}: {
  store: PitterStore
  tab: AgentTab
  active: boolean
  /** Mobile screen (section 5.3): padding 16, gap 18, 14px. */
  mobile?: boolean
}) {
  const { t } = useI18n()
  const { hostId, sessionId, worktreeId } = tab
  // A conversation without history is also connected once its first snapshot arrives.
  const { settings, loaded } = usePitterSettings()
  const tree = usePitter(store, (s) =>
    worktreeId ? s.trees[hostId]?.flatMap((r) => r.worktrees).find((w) => w.id === worktreeId) : undefined,
  )
  const visible = useChatVisible()
  const reading = active && visible
  const wantsSuggestions = reading && loaded && settings.nativeChatPromptSuggestions
  const currentPreference = useEffectEvent(() => wantsSuggestions)
  const connection = useRef<AgentSession>(undefined)
  const [received, setReceived] = useState<{ hostId: string; sessionId: string; view?: AgentView; ended?: string }>()
  const currentSession = received?.hostId === hostId && received.sessionId === sessionId ? received : undefined
  const view = currentSession?.view ?? emptyView
  const ended = currentSession?.ended
  const [menu, setMenu] = useState<'model' | 'permission' | null>(null)
  const menuOpen = menu !== null
  const [modes, setModes] = useState<PermissionMode[] | undefined>()
  const [models, setModels] = useState<AgentModel[] | undefined>()
  const [current, setCurrent] = useState<{ model?: string; effort?: string; permissionMode?: string }>({})
  const summary = usePitter(store, (s) =>
    tab.sessionId ? s.agents[tab.hostId]?.find((x) => x.sessionId === tab.sessionId) : undefined,
  )
  const offline = usePitter(
    store,
    (s) => s.disconnected || s.hosts.some((h) => h.id === tab.hostId && h.state !== 'connected'),
  )
  const teams = usePitter(store, (s) => s.teams)
  const members = usePitter(store, (s) => s.members)
  const people = useMemo(() => callTargets({ teams, members }), [teams, members])
  const scroller = useRef<HTMLDivElement>(null)
  const composer = useRef<ComposerHandle>(null)
  const queueControls = useRef<{ sendHead(): void }>(null)
  useLayoutEffect(() => {
    if (!active) return
    const quote = store.takeAgentQuote(tab)
    if (quote && (ended || offline || !composer.current?.quote(quote))) store.notify(t('term.quoteFailed'))
  }, [active, store, tab, ended, offline, t])
  const navigation = useRef<Navigation | null>(null)
  const reply = useCallback((item: AgentItem) => composer.current?.reply(item), [])
  const earlier = useRef<HTMLButtonElement>(null)
  const fill = useRef({ pages: 0, height: 0 })
  const log = useRef<HTMLDivElement>(null)
  // While the user has scrolled up to read, new items or growing images do not pull the view down.
  const stick = useStick(scroller, log)

  useEffect(() => {
    if (!sessionId) return
    const session = store.connectAgent(
      hostId,
      sessionId,
      {
        update: (view) => setReceived({ hostId, sessionId, view }),
        ended: (reason) =>
          setReceived((prev) =>
            prev?.hostId === hostId && prev.sessionId === sessionId
              ? { ...prev, ended: reason }
              : { hostId, sessionId, ended: reason },
          ),
      },
      currentPreference(),
    )
    connection.current = session
    return () => {
      connection.current = undefined
      session.dispose()
    }
  }, [store, hostId, sessionId])

  useEffect(() => {
    fill.current = { pages: 0, height: 0 }
  }, [hostId, sessionId])
  useEffect(() => {
    const root = scroller.current
    const button = earlier.current
    const history = view.history
    if (
      !root ||
      !button ||
      !active ||
      offline ||
      ended ||
      history?.state !== 'ready' ||
      typeof IntersectionObserver === 'undefined'
    )
      return
    let live = true
    const observer = new IntersectionObserver(
      (entries) => {
        if (!live || !entries.at(-1)?.isIntersecting || !root.clientHeight) return
        const height = root.scrollHeight
        if (height - root.clientHeight <= 4) {
          const content = log.current?.scrollHeight ?? 0
          if (fill.current.pages >= 4 || content <= fill.current.height) return
          fill.current = { pages: fill.current.pages + 1, height: content }
        } else if (height - root.clientHeight - root.scrollTop <= 4) return
        history.load()
      },
      { root, rootMargin: '600px 0px 0px 0px' },
    )
    observer.observe(button)
    return () => {
      live = false
      observer.disconnect()
    }
  }, [active, offline, ended, view.history])

  useLayoutEffect(() => stick.settle(), [stick, view, active])

  // Reads the options once when a session appears, so the model button can show a name instead of an id.
  useEffect(() => connection.current?.setSuggestions(wantsSuggestions), [wantsSuggestions])
  const tabId = tab.id
  useEffect(() => {
    if (offline || (!sessionId && !menuOpen)) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    // Before a new session opens, the host may return an empty result while it prepares the model list.
    const load = async (attempt: number) => {
      try {
        const o = await store.agentOptions(tabId)
        if (!live) return
        setModes(o.permissionModes)
        if (menuOpen && !sessionId && worktreeId && !o.models.length && attempt < 2) {
          timer = setTimeout(() => void load(attempt + 1), attempt === 0 ? 750 : 2000)
          return
        }
        setModels(o.models)
        setCurrent(o.current)
      } catch (e) {
        if (!live || !menuOpen) return
        setModels([])
        setModes((m) => m ?? [])
        store.notify(e)
      }
    }
    void load(0)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [store, tabId, sessionId, worktreeId, menuOpen, offline])

  const readTool = useCallback(
    async (itemId: string, revision: number) =>
      sessionId ? store.toolOutput(hostId, sessionId, itemId, revision) : null,
    [hostId, sessionId, store],
  )
  const onApprove = useCallback(
    (itemId: string, revision: number, optionId: string) => store.approve(tabId, itemId, revision, optionId),
    [store, tabId],
  )
  const onAnswer = useCallback(
    (itemId: string, revision: number, answers: AgentAnswer[]) => store.answer(tabId, itemId, revision, answers),
    [store, tabId],
  )
  const onQueueNote = useCallback((note: string, text?: string) => composer.current?.take(note, text), [])
  const visuals = useMemo<VisualSource | undefined>(
    () =>
      sessionId
        ? {
            read: (file, lang, signal) => store.client.visual(hostId, sessionId, file, lang, signal),
            viewImage: (gallery) => composer.current?.view(gallery),
            image: (item, index, signal) => store.client.chatImage(hostId, sessionId, item, index, signal),
            scroller,
          }
        : undefined,
    [store, hostId, sessionId],
  )
  const review = useTurnReview(
    store,
    hostId,
    worktreeId,
    reading,
    offline,
    settings.nativeChatOpenedPullRequests ? view.items : [],
  )
  const [picking, setPicking] = useState(false)
  const [forking, setForking] = useState(false)
  const canFork =
    loaded &&
    settings.nativeChatContinueInTerminalButton &&
    sessionId &&
    worktreeId &&
    !tab.assistant &&
    !tab.memberId &&
    ['claude', 'codex', 'grok'].includes(tab.agent)
  const closeMenu = useCallback(() => setMenu(null), [])
  const toggle = (which: 'model' | 'permission') => {
    if (!models?.length) setModels(undefined)
    setMenu(menu === which ? null : which)
  }
  const permission = sessionId ? current.permissionMode : tab.permissionMode
  const speech = store.client.speech
  const voice = useMemo(() => ({ speech, hostId, worktreeId }), [speech, hostId, worktreeId])

  const modelId = current.model ?? tab.model ?? summary?.model
  const model = models?.find((m) => m.id === modelId)
  const effortId = current.effort ?? tab.effort ?? (summary?.model === modelId ? summary?.effort : undefined)
  const effortShort =
    effortId === 'minimal' || effortId === 'medium' || effortId === 'xhigh' ? t(`agent.effort.${effortId}`) : undefined
  const effortModel = model ?? (!modelId ? models?.find((m) => m.isDefault) : undefined)
  const effort = effortModel?.efforts.find((e) => e.value === effortId)?.label ?? effortId

  const items = useMemo<AgentItem[]>(
    () =>
      view.items.length === 0 && tab.pendingText !== undefined
        ? [
            {
              id: 'pending',
              revision: 0,
              kind: 'user',
              text: tab.assistant ? visibleRequest(tab.pendingText) : tab.pendingText,
            },
          ]
        : // Also strips the guidance from an assistant conversation that has not started afresh. If the text is unchanged, reuses the same value to avoid a redraw.
          view.items.map((i) => {
            const text = i.kind === 'user' && i.text ? visibleRequest(i.text) : i.text
            return text === i.text ? i : { ...i, text }
          }),
    [view.items, tab.pendingText, tab.assistant],
  )
  const pending = useMemo(
    () =>
      items.filter(
        (i) =>
          !i.historical &&
          ((i.kind === 'approval' && i.approval?.state === 'pending') ||
            (i.kind === 'question' && i.ask?.state === 'pending' && i.ask.questions.length > 0)),
      ),
    [items],
  )
  const transcript = useMemo(
    () => (pending.length ? items.filter((i) => !pending.includes(i)) : items),
    [items, pending],
  )
  const { dock, tight } = useDockFit(pending.length > 0)

  const marker = useNewMessages(
    hostId,
    sessionId,
    reading,
    view.items,
    view.working,
    settings.nativeChatMarkNewMessages,
    stick.revealMarker,
  )
  return (
    <div
      data-agent-pane
      className="chat"
      style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}
    >
      {canFork && (
        <button
          type="button"
          disabled={offline || forking}
          style={{
            alignSelf: 'flex-end',
            margin: '6px 12px 0',
            color: 'var(--muted)',
            fontSize: 12,
            padding: '6px 10px',
          }}
          onClick={async () => {
            setForking(true)
            try {
              await store.openAgentTerminal(tabId, true)
            } finally {
              setForking(false)
            }
          }}
        >
          {t('agent.forkTerminal')}
        </button>
      )}
      <ChatFiles store={store} hostId={hostId} worktreeId={active && !offline ? worktreeId : undefined}>
        <Transcript
          navigationRef={navigation}
          reply={reply}
          items={transcript}
          scroller={scroller}
          log={log}
          stick={stick}
          mobile={mobile}
        >
          {!offline && !ended && !view.working && view.items.length === 0 && tab.pendingText === undefined && (
            <div style={{ color: 'var(--muted)', textAlign: 'center', paddingTop: 40 }}>
              {sessionId && !currentSession?.view
                ? t('agent.connecting')
                : tab.assistant
                  ? t('assistant.welcome')
                  : t('agent.empty')}
            </div>
          )}
          {!view.history && items[0]?.historical && <div className="history-start">{t('agent.historyStart')}</div>}
          {view.history && (
            <button
              type="button"
              ref={earlier}
              className="history-load"
              onClick={view.history.load}
              disabled={offline || !!ended || view.history.state === 'loading'}
            >
              {t(
                view.history.state === 'failed'
                  ? 'agent.olderFailed'
                  : view.history.state === 'loading'
                    ? 'agent.olderLoading'
                    : 'agent.older',
              )}
            </button>
          )}
          <ToolOutputContext.Provider value={readTool}>
            <PreviewScope
              client={store.client}
              host={hostId}
              enabled={!!sessionId && reading && !offline && loaded && settings.nativeChatLinkPreviews}
            >
              <AgentItems
                startedAt={active && !offline && !ended ? view.startedAt : undefined}
                pr={review?.host === hostId && review.tree === worktreeId ? (review.pr ?? undefined) : undefined}
                newAt={marker.id}
                paged={!!view.history || !!items[0]?.historical}
                items={transcript}
                mobile={mobile}
                working={view.working}
                visuals={visuals}
                onApprove={onApprove}
                onAnswer={onAnswer}
                offline={offline || !!ended}
              />
            </PreviewScope>
          </ToolOutputContext.Provider>
          {active && !offline && !ended && !pending.length && (
            <TurnActivity
              agent={tab.agent}
              items={transcript}
              sending={tab.pendingText !== undefined && !view.items.length}
              working={view.working}
            />
          )}
          {offline && <div role="status">{t('agent.reconnecting')}</div>}
          {!offline && ended && (
            <div style={{ fontSize: 12, color: 'var(--redtext)', textAlign: 'center' }}>
              {t('agent.ended', { reason: ended })}
            </div>
          )}
        </Transcript>
      </ChatFiles>
      {sessionId && <ChatComputer store={store} hostId={hostId} sessionId={sessionId} mobile={mobile} />}
      <div ref={dock} className="chat-dock" data-prompts={pending.length || undefined}>
        {view.queue && (
          <QueueList
            ref={queueControls}
            queue={view.queue}
            agent={tab.agent}
            working={view.working}
            tight={tight}
            mobile={mobile}
            disabled={offline || !!ended}
            onAction={(action) => store.changeQueue(tabId, action)}
            onNote={onQueueNote}
            {...(tab.assistant ? { visible: visibleRequest } : {})}
          />
        )}
        <PendingPrompts
          scope={[hostId, sessionId]}
          items={pending}
          mobile={mobile}
          disabled={!active || offline || !!ended}
          onApprove={onApprove}
          onAnswer={onAnswer}
        />
        <Composer
          recallItems={view.items.length ? transcript : undefined}
          ref={composer}
          onReveal={(id) => {
            if (navigation.current) navigation.current.jump(id)
            else revealMessage(scroller.current, id)
          }}
          onDraftInput={marker.dismiss}
          suggestion={wantsSuggestions && !menuOpen && !view.queue?.messages.length ? view.promptSuggestion : undefined}
          details={tree ? [tree.displayName, tree.branch].filter(Boolean).join('  ·  ') : undefined}
          {...(active && !offline && !ended ? { people } : {})}
          {...(worktreeId && active && !offline && !ended
            ? { files: store.client.files, skills: store.workspaceSkills, hostId, worktreeId }
            : {})}
          {...(sessionId && active && !offline && !ended ? { commands: store.agentCommands, hostId, sessionId } : {})}
          agent={tab.agent}
          fixedModel={!!tab.assistant && !sessionId}
          agentName={tab.assistant ? assistantName(tab.title, t) : tab.memberId ? tab.title : engineOf(tab.agent).name}
          working={!offline && !ended && view.working}
          escapeStops={active && pending.length === 0}
          busy={offline || !!ended || tab.pendingText !== undefined}
          {...(view.contextPercent !== undefined ? { contextPercent: view.contextPercent } : {})}
          {...(model?.label || modelId ? { modelLabel: model?.label ?? modelId } : {})}
          {...(effort ? { effortLabel: effort } : {})}
          {...(effortShort ? { effortShort } : {})}
          modelMenu={
            menu === 'model' ? (
              <ModelMenu
                agent={tab.agent}
                models={models}
                current={{ ...(modelId ? { model: modelId } : {}), ...(effortId ? { effort: effortId } : {}) }}
                disabled={picking}
                onPick={async (key, value) => {
                  if (picking) return
                  setPicking(true)
                  try {
                    if (!(await store.setAgentOption(tab.id, key, value))) return
                    setCurrent((c) => {
                      if (key === 'model' && value !== modelId) {
                        const { effort: _, ...rest } = c
                        return { ...rest, model: value }
                      }
                      return { ...c, [key]: value }
                    })
                    if (key === 'effort') closeMenu()
                  } finally {
                    setPicking(false)
                  }
                }}
                onDismiss={closeMenu}
              />
            ) : null
          }
          onModelClick={() => toggle('model')}
          {...(permission ? { permission } : {})}
          permissionMenu={
            menu === 'permission' ? (
              <PermissionMenu
                modes={modes}
                current={permission}
                onPick={(mode) => {
                  closeMenu()
                  void store.setPermission(tab.id, mode).then((ok) => {
                    if (ok) setCurrent((c) => ({ ...c, permissionMode: mode }))
                  })
                }}
                onDismiss={closeMenu}
              />
            ) : null
          }
          onPermissionClick={() => toggle('permission')}
          voice={voice}
          compact={mobile}
          {...(view.queue && canSendHead(view.queue, tab.agent, view.working) && active && !pending.length
            ? { onSendHead: () => queueControls.current?.sendHead() }
            : {})}
          onSend={(text, files, queue) => {
            if (settings.nativeChatScrollToLatestOnSend) stick.follow()
            return store.sendAgent(tab.id, text, files, queue)
          }}
          onStop={() => store.stopAgent(tab.id)}
        />
      </div>
    </div>
  )
}
