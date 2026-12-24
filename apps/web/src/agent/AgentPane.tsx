import { PreviewScope } from './LinkPreview.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { chatFontOf } from '../settings/appearance.js'
import type { PullRequest, AgentAnswer, AgentModel, PermissionMode } from '@pitter/protocol'
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { usePitter, type AgentSession, type AgentTab, type AgentView, type PitterStore } from '../api/store.js'
import { ChatComputer } from '../computer/ChatComputer.js'
import { useI18n } from '../i18n/index.js'
import { AgentItems, type VisualSource } from './AgentItems.js'
import { visibleRequest } from './Assistant.js'
import { Composer, type ComposerHandle } from './Composer.js'
import { engineOf } from './EngineMark.js'
import { ModelMenu } from './ModelMenu.js'
import { PermissionMenu } from './PermissionMenu.js'
import { QueueList } from './QueueList.js'
import { useStick } from './use-stick.js'

function visibility(subscribe: () => void) {
  document.addEventListener('visibilitychange', subscribe)
  return () => document.removeEventListener('visibilitychange', subscribe)
}
const isVisible = () => !document.hidden
/** 에이전트 탭 본문(01-design-mockup 4.2절): 가운데 736 대화 목록 + 컴포저. */
export function AgentPane({
  store,
  tab,
  active,
  mobile = false,
}: {
  store: PitterStore
  tab: AgentTab
  active: boolean
  /** 모바일 화면(5.3절): padding 16, 간격 18, 14px. */
  mobile?: boolean
}) {
  const { t } = useI18n()
  const { settings, loaded } = usePitterSettings()
  const [view, setView] = useState<AgentView>({ items: [], working: false })
  const [ended, setEnded] = useState<string | undefined>()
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
  const scroller = useRef<HTMLDivElement>(null)
  const composer = useRef<ComposerHandle>(null)
  const log = useRef<HTMLDivElement>(null)
  // 사용자가 위로 올려 읽는 중이면 새 항목이 오거나 그림이 커져도 끌어내리지 않는다.
  const stick = useStick(scroller, log)

  const { hostId, sessionId, worktreeId } = tab
  const tree = usePitter(store, (s) =>
    worktreeId ? s.trees[hostId]?.flatMap((r) => r.worktrees).find((w) => w.id === worktreeId) : undefined,
  )
  const visible = useSyncExternalStore(visibility, isVisible, () => true)
  const reading = active && visible
  const wantsSuggestions = reading && loaded && settings.nativeChatPromptSuggestions
  const currentPreference = useEffectEvent(() => wantsSuggestions)
  const connection = useRef<AgentSession>(undefined)
  useEffect(() => {
    if (!sessionId) return
    const session = store.connectAgent(
      hostId,
      sessionId,
      {
        update: (v) => {
          setEnded(undefined)
          setView(v)
        },
        ended: setEnded,
      },
      currentPreference(),
    )
    connection.current = session
    return () => {
      connection.current = undefined
      session.dispose()
    }
  }, [store, hostId, sessionId])
  useEffect(() => connection.current?.setSuggestions(wantsSuggestions), [wantsSuggestions])

  // 탭을 떠나는 시점의 마지막 항목만 기억한다. 같은 항목의 스트리밍 갱신은 새 메시지가 아니다.
  const [read, setRead] = useState({
    sessionId,
    reading,
    enabled: settings.nativeChatMarkNewMessages,
    tail: undefined as string | undefined,
    marker: undefined as string | undefined,
  })
  if (read.sessionId !== sessionId || read.reading !== reading || read.enabled !== settings.nativeChatMarkNewMessages) {
    let next: string | undefined
    if (
      reading &&
      !read.reading &&
      read.enabled &&
      settings.nativeChatMarkNewMessages &&
      sessionId &&
      read.sessionId === sessionId
    ) {
      const at = read.tail === undefined ? -1 : view.items.findIndex((item) => item.id === read.tail)
      if (at >= 0 || read.tail === undefined)
        next = view.items.slice(at + 1).find((item) => item.kind === 'assistant' || item.kind === 'user')?.id
    }
    setRead({
      sessionId,
      reading,
      enabled: settings.nativeChatMarkNewMessages,
      tail: view.items.at(-1)?.id,
      marker: next,
    })
  }
  const marker = read.marker
  useLayoutEffect(() => {
    if (reading) stick.settle()
  }, [reading, stick, view])
  useLayoutEffect(() => {
    if (marker) stick.revealMarker()
  }, [marker, stick])

  // 모델 버튼에 id 대신 이름을 쓰려고, 세션이 생기면 옵션을 한 번 읽어 둔다.
  const tabId = tab.id
  useEffect(() => {
    if (offline || (!sessionId && !menuOpen)) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    // 새 세션을 열기 전에는 호스트가 모델 목록을 준비하는 동안 빈 결과가 올 수 있다.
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
            image: (item, index, signal) => store.client.chatImage(hostId, sessionId, item, index, signal),
            scroller,
          }
        : undefined,
    [store, hostId, sessionId],
  )
  const latestOpened = settings.nativeChatOpenedPullRequests
    ? view.items.findLast((i) => i.activity?.opened?.length)?.activity?.opened?.at(-1)?.url
    : undefined
  const [review, setReview] = useState<{ host: string; tree: string; pr: PullRequest | null }>()
  useEffect(() => {
    if (!reading || offline || !latestOpened || !worktreeId) return
    let live = true
    void store.client.review
      .status(hostId, worktreeId, false)
      .then(({ pr }) => {
        if (live) setReview({ host: hostId, tree: worktreeId, pr })
      })
      .catch(() => {
        /* 제목을 읽지 못하면 생성 결과의 주소로 표시한다. */
      })
    return () => {
      live = false
    }
  }, [reading, offline, latestOpened, store, hostId, worktreeId])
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
  const effortModel = model ?? (!modelId ? models?.find((m) => m.isDefault) : undefined)
  const effort = effortModel?.efforts.find((e) => e.value === effortId)?.label ?? effortId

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
      <div
        ref={scroller}
        onScroll={stick.onScroll}
        // relative가 없으면 안의 absolute 요소가 이 칸을 벗어나 앱 전체를 밀어 올린다.
        style={{ position: 'relative', flex: 1, minHeight: 0, overflowY: 'auto', overflowAnchor: 'none' }}
      >
        <div
          ref={log}
          role="log"
          style={{
            maxWidth: { comfortable: 768, wide: 1024, full: 'none' }[settings.nativeChatWidth],
            lineHeight: settings.nativeChatLineHeight,
            ...chatFontOf(settings, mobile),
            margin: '0 auto',
            padding: mobile ? 16 : '40px 21px 32px',
            boxSizing: 'border-box',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          {view.items.length === 0 && tab.pendingText === undefined && (
            <div style={{ color: 'var(--muted)', textAlign: 'center', paddingTop: 40 }}>
              {sessionId ? t('agent.connecting') : tab.assistant ? t('assistant.welcome') : t('agent.empty')}
            </div>
          )}
          <PreviewScope
            client={store.client}
            host={hostId}
            enabled={!!sessionId && reading && !offline && loaded && settings.nativeChatLinkPreviews}
          >
            <AgentItems
              items={
                view.items.length === 0 && tab.pendingText !== undefined
                  ? [
                      {
                        id: 'pending',
                        revision: 0,
                        kind: 'user',
                        text: tab.assistant ? visibleRequest(tab.pendingText) : tab.pendingText,
                      },
                    ]
                  : tab.assistant
                    ? view.items.map((i) => (i.kind === 'user' && i.text ? { ...i, text: visibleRequest(i.text) } : i))
                    : view.items
              }
              mobile={mobile}
              pr={review?.host === hostId && review.tree === worktreeId ? (review.pr ?? undefined) : undefined}
              marker={marker}
              working={view.working}
              visuals={visuals}
              onApprove={onApprove}
              onAnswer={onAnswer}
              offline={offline || !!ended}
            />
          </PreviewScope>
          {offline && <div role="status">{t('agent.reconnecting')}</div>}
          {!offline && ended && (
            <div style={{ fontSize: 12, color: 'var(--redtext)', textAlign: 'center' }}>
              {t('agent.ended', { reason: ended })}
            </div>
          )}
        </div>
      </div>
      {sessionId && <ChatComputer store={store} hostId={hostId} sessionId={sessionId} mobile={mobile} />}
      {view.queue && (
        <QueueList
          queue={view.queue}
          mobile={mobile}
          disabled={offline || !!ended}
          onAction={(action) => store.changeQueue(tabId, action)}
          onNote={onQueueNote}
          {...(tab.assistant ? { visible: visibleRequest } : {})}
        />
      )}
      <Composer
        suggestion={wantsSuggestions && !menuOpen && !view.queue?.messages.length ? view.promptSuggestion : undefined}
        details={tree ? [tree.displayName, tree.branch].filter(Boolean).join('  ·  ') : undefined}
        ref={composer}
        agent={tab.agent}
        fixedModel={!!tab.assistant && !sessionId}
        agentName={tab.assistant ? t('assistant.name') : tab.memberId ? tab.title : engineOf(tab.agent).name}
        working={!offline && !ended && view.working}
        busy={offline || !!ended || tab.pendingText !== undefined}
        {...(view.contextPercent !== undefined ? { contextPercent: view.contextPercent } : {})}
        {...(model?.label || modelId ? { modelLabel: model?.label ?? modelId } : {})}
        {...(effort ? { effortLabel: effort } : {})}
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
        onSend={(text, files) => {
          if (settings.nativeChatScrollToLatestOnSend) stick.follow()
          return store.sendAgent(tab.id, text, files)
        }}
        onStop={() => store.stopAgent(tab.id)}
      />
    </div>
  )
}
