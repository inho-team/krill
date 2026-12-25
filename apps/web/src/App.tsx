import { ReviewContext, type ReviewPlugin } from './settings/plugin-suggestions.js'
import { usePrimarySelection } from './settings/primary-selection.js'
import { preferred } from './device/opening.js'
import { RecentTabs } from './chrome/RecentTabs.js'
import { paneHint } from './terminal/pane-shortcuts.js'
import { useRooms } from './chrome/rooms.js'
import { RoomView, RoomDialog } from './chrome/RoomView.js'
import { Channels, Sender, ThreadFeed } from './chrome/Channels.js'
import { usePendingTools } from './chrome/BotTools.js'
import { BranchIcon, TerminalIcon, FileIcon } from './theme/icons.js'
import {
  scopeOf,
  quickMoveKey,
  useBindings,
  chord,
  actions,
  displayKeys,
  matchesKey,
  isAgentKey,
  agentId,
} from './settings/bindings.js'
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Schedule } from './schedule/Schedule.js'
import { Videos } from './video/Videos.js'
import { ASSISTANT_ID, canPreview, ticketKey } from '@pitter/protocol'
import type { AgentStatus, AgentSummary, TicketStatus, WhoAmI } from '@pitter/protocol'
import {
  shownPane,
  screenHosts,
  tabStatus,
  usePitter,
  worktreeOptions,
  type PitterStore,
  type Tab,
  type WorktreeRef,
  type DiffSource,
} from './api/store.js'
import { unsaved } from './api/drafts.js'
import { browserErrorText } from './browser/AddressBar.js'
import { DefaultBotRow } from './agent/Assistant.js'
import { AgentsPanel } from './chrome/AgentsPanel.js'
import { AssistantDialog } from './team/AssistantDialog.js'
import { MemberDialog } from './team/MemberDialog.js'
import { TeamDialog } from './team/TeamDialog.js'
import { appHeight, useKeyboardInset } from './theme/keyboard-inset.js'
import { PersonPlusIcon, PlusIcon, SearchIcon } from './theme/icons.js'
import { AddHostDialog } from './chrome/AddHostDialog.js'
import { NoHosts } from './chrome/EmptyState.js'
import { AppRail } from './chrome/AppRail.js'
import { BrandRow, PanelButton } from './chrome/Header.js'
import { Notices } from './chrome/Notices.js'
import './chrome/panels.css'
import { RightToolBar } from './chrome/RightToolBar.js'
import { usePanelState } from './chrome/usePanelState.js'
import { tabTarget, workspaceKey } from './chrome/panel-routing.js'
import { worktreeOf } from './api/store.js'
import { RefreshIcon, DotsIcon } from './theme/icons.js'
import { useKept } from './git/kept.js'
import { usePanelLayout } from './chrome/panel-layout.js'
import { usePanelWidths } from './chrome/panel-widths.js'
import { PanelGrip } from './chrome/PanelGrip.js'
import { RemoteDialog } from './chrome/RemoteDialog.js'
import { SidePanel } from './chrome/SidePanel.js'
import { SpacesTree, TreeMemory } from './chrome/SpacesTree.js'
import { MachineTools } from './chrome/MachineTools.js'
import { TidyTool } from './worktree/TidyTool.js'
import { StatusBar } from './chrome/StatusBar.js'
import { ContextMenu } from './chrome/ContextMenu.js'
import { renamable, tabMenuItems, type MenuItem } from './chrome/tab-menu.js'
import { TabKeys } from './chrome/TabKeys.js'
import { TabRow, tabTitle } from './chrome/TabRow.js'
import { ExtensionPrompts } from './browser/extensions/ExtensionPromptDialog.js'
import { ConflictBar } from './git/ConflictBar.js'
import { FileDialog, type FileTask } from './git/FileDialog.js'
import { FilesPanel } from './git/FilesPanel.js'
import { FindDialog, type FindMode } from './git/FindDialog.js'
import { ReviewBar, ReviewTools } from './git/ReviewBar.js'
import { COMMIT_FIELD, GitPanel } from './git/GitPanel.js'
import { useGit } from './git/useGit.js'
import { useI18n, type Lang } from './i18n/index.js'
import { primaryUsage } from './settings/appearance.js'
import { useFloatingWorkspace } from './settings/FloatingWorkspace.js'
import { SettingsDialog, type SettingsSection } from './settings/SettingsDialog.js'
import { useOpenSpace } from './pwa/open-space.js'
import { usePitterSettings } from './settings/SettingsProvider.js'
import { QuickMove, type MoveItem } from './chrome/QuickMove.js'
import { NewTabMenu } from './terminal/NewTabMenu.js'
import { DevicePicker } from './device/DevicePicker.js'
import { KanbanDialog } from './ticket/KanbanDialog.js'
import { TicketDialog } from './ticket/TicketDialog.js'
import { WorkflowEditor } from './workflow/WorkflowEditor.js'
import { TicketsPanel } from './ticket/TicketsPanel.js'
import { NewWorktreeDialog, type RepoAt } from './worktree/NewWorktreeDialog.js'
import { RemoveWorktreeDialog, type WorktreeAt } from './worktree/RemoveWorktreeDialog.js'
import { UI_FONT } from './theme/fonts.js'

export type AppProps = {
  store: PitterStore
  version: string
  /** 탭 본문(터미널 분할 보기). 시험에서는 xterm 없이 바꿔 끼운다. */
  renderTab?: (tab: Tab, active: boolean) => ReactNode
  /** 등록한 기기(넓은 화면 태블릿 등)에서는 폰 접속 설정을 열지 않는다(로컬 창 API만 있다). */
  who?: WhoAmI
  /** 화면 언어(기기마다 따로 둔다). 설정 General에서 바꾼다. */
  lang?: Lang
  onLang?(l: Lang): void
}

/** 데스크톱 골격(4.0.1절): 레일 48 · 왼쪽 280 · 가운데 · 오른쪽 360(양옆은 끌어서 조절) · 상태 표시줄 34. 헤더 줄 없이 모든 영역이 창 맨 위에서 시작한다. */
export function App({ store, version, renderTab, who, lang = 'en', onLang }: AppProps) {
  const { t } = useI18n()
  const hosts = usePitter(store, (s) => s.hosts)
  const trees = usePitter(store, (s) => s.trees)
  const tabs = usePitter(store, (s) => s.tabs)
  const activeTabId = usePitter(store, (s) => s.activeTabId)
  const selected = usePitter(store, (s) => s.selectedWorktree)
  const notices = usePitter(store, (s) => s.notices)
  const agents = usePitter(store, (s) => s.agents)
  const agentsAvailable = usePitter(store, (s) => s.agentsAvailable)
  const [treeMemory] = useState(() => new TreeMemory())
  const [leftTab, setLeftTab] = useState<'agents' | 'spaces'>('spaces')
  const {
    rightTab: requested,
    pick: setRightTab,
    collapsed: classicPanels,
    fold: classicFold,
  } = usePanelState(store.client, selected)
  const [channels, setChannels] = useState(false)
  const toolWaiting = usePendingTools(store.client.botTools)
  const rooms = useRooms(store.client, channels)
  const roomOwners = useMemo(
    () => new Map(rooms.data.sessions.map((s) => [JSON.stringify([s.hostId, s.sessionId]), s.memberId])),
    [rooms.data.sessions],
  )
  const [conversation, setConversation] = useState(true)
  const [overview, setOverview] = useState(false)
  const [filter, setFilter] = useState('')
  const [channelPanels, setChannelPanels] = useState({ left: false, right: true })
  const collapsed = channels ? channelPanels : classicPanels
  const fold = channels
    ? (side: 'left' | 'right', value: boolean) => setChannelPanels((o) => ({ ...o, [side]: value }))
    : classicFold
  const repo = selected && trees[selected.hostId]?.find((r) => r.worktrees.some((w) => w.id === selected.worktreeId))
  const target = repo?.worktrees.find((w) => w.id === selected?.worktreeId)
  const targetName = repo && target ? repo.name + ' / ' + target.displayName : ''
  const supportsGit = !repo?.folderOnly && repo?.kind !== 'krill'
  const rightTab = !supportsGit && (requested === 'git' || requested === 'checks') ? 'files' : requested
  const disconnected = usePitter(store, (s) => s.disconnected)
  const offline = selected && (disconnected || hosts.find((h) => h.id === selected.hostId)?.state !== 'connected')
  const [created, setCreated] = useState<{ key: string; path: string }>()
  const folders = useKept<ReadonlySet<string>>(store.client, selected, 'folders', new Set<string>())
  const usage = usePitterSettings()
  usePrimarySelection(usage.settings.primarySelectionMiddleClickPaste)
  const [showHidden, setShowHidden] = useKept(store.client, selected, 'hidden', true)
  const [showIgnored, setShowIgnored] = useKept(store.client, selected, 'ignored', usage.settings.showGitIgnoredFiles)
  const git = useGit(store.client, offline || !supportsGit ? undefined : selected, {
    full: true,
    onError: store.notify,
  })
  const [finding, setFinding] = useState<FindMode>()
  const [findTarget, setFindTarget] = useState(workspaceKey(selected))
  if (findTarget !== workspaceKey(selected) || (offline && finding)) {
    setFindTarget(workspaceKey(selected))
    setFinding(undefined)
  }
  const closeFind = useCallback(() => setFinding(undefined), [])
  const [fileTask, setFileTask] = useState<{ at: WorktreeRef; task: FileTask }>()
  if (fileTask && (offline || workspaceKey(fileTask.at) !== workspaceKey(selected))) setFileTask(undefined)
  const closeFileTask = () => setFileTask((current) => (current === fileTask ? undefined : current))
  /** 화면에서 파일을 만들거나 지울 때마다 늘어난다. */
  const [filesRev, setFilesRev] = useState(0)
  const fileMenu = (path: string, folder: boolean): MenuItem[] => {
    const pick = (op: FileTask['op']) => () => selected && setFileTask({ at: selected, task: { op, path, folder } })
    return [
      ...(folder ? [{ label: t('files.newIn'), run: pick('new') }] : []),
      ...(!folder && window.pitter?.browser && canPreview(path)
        ? [
            {
              label: t('files.preview'),
              run: () => void (selected && store.openDoc(selected, path).catch(store.notify)),
            },
          ]
        : []),
      { label: t('files.renameItem'), run: pick('rename') },
      { label: t('files.deleteItem'), danger: true, run: pick('delete') },
    ]
  }
  const active = tabs.find((tab) => tab.id === activeTabId)
  const currentFile =
    active?.kind === 'file' && workspaceKey(active) === workspaceKey(selected) ? active.path : undefined
  /** 위 폴더를 펼치고 트리에서 그 파일로 간다. 걸러져 있으면 그 필터만 다시 켠다. */
  const revealFile = (at: WorktreeRef, path: string) => {
    const next = new Set(folders[0])
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) next.add(parts.slice(0, i).join('/'))
    folders[1](next)
    if (parts.some((part) => part.startsWith('.'))) setShowHidden(true)
    if (!showIgnored && git.status)
      store.client.git
        .ignored(at.hostId, at.worktreeId, [path])
        .then((found) => found.length > 0 && setShowIgnored(true))
        .catch(store.notify)
    setCreated({ key: workspaceKey(at), path })
  }
  const gitBadge = git.status
    ? [git.status.changes.length || undefined, git.status.ahead ? `↑${git.status.ahead}` : undefined]
        .filter(Boolean)
        .join(' · ') || undefined
    : undefined
  const [adding, setAdding] = useState(false)
  const [remoteOpen, setRemoteOpen] = useState(false)
  const [pluginReview, setPluginReview] = useState<ReviewPlugin>()
  const [settingsAt, setSettingsAt] = useState<SettingsSection>()
  const openSettings = (section: SettingsSection = 'general') => setSettingsAt(section)
  const changeSection = (section?: SettingsSection) => {
    setPluginReview(undefined)
    setSettingsAt(section)
  }
  const { editorEndOfLine, editorInsertFinalNewline, editorFormatOnSave } = usage.settings
  useLayoutEffect(() => {
    store.configureEditorSave({
      editorEndOfLine,
      editorInsertFinalNewline,
      editorFormatOnSave,
      onFormatFailed: (path) => store.notify(new Error(t('file.formatFailed', { path }))),
    })
  }, [store, editorEndOfLine, editorInsertFinalNewline, editorFormatOnSave, t])
  const [menuOpen, setMenuOpen] = useState(false)
  /** 이름을 고치는 탭. */
  const [renaming, setRenaming] = useState<string>()
  const bells = usePitter(store, (s) => s.bells)
  const [newIn, setNewIn] = useState<RepoAt>()
  const [removing, setRemoving] = useState<WorktreeAt>()
  const [pickingDevice, setPickingDevice] = useState<'auto' | 'manual'>()
  const localId = hosts.find((h) => h.isLocal && h.state === 'connected')?.id
  const emulator = localId ? (usage.settings.emulatorByHost[localId] ?? {}) : {}
  const simulatorEnabled = window.pitter?.platform !== 'win32' && emulator.enabled !== false
  function launchSimulator(mode: 'auto' | 'manual') {
    if (!simulatorEnabled) return
    setMenuOpen(false)
    setPickingDevice(mode)
  }

  const [moving, setMoving] = useState(false)
  const closeMove = useCallback(() => setMoving(false), [])
  /** 다른 창이 떠 있으면 그 위에 겹쳐 열지 않는다. */
  const openMove = () => !document.querySelector('[role=dialog]') && setMoving(true)
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  const [ctx, setCtx] = useState<{ items: MenuItem[]; x: number; y: number; keyboard?: boolean; tab?: string } | null>(
    null,
  )

  const inset = useKeyboardInset()
  const layout = usePanelLayout()
  const panels = usePanelWidths(collapsed)
  const docked = (side: 'left' | 'right') => layout[side] === 'docked' && !collapsed[side]
  const grip = (side: 'left' | 'right') =>
    docked(side) && (
      <PanelGrip
        side={side}
        label={t(side === 'left' ? 'panel.resizeLeft' : 'panel.resizeRight')}
        width={panels.widths[side]}
        max={panels.max[side]}
        onResize={(w) => panels.resize(side, w)}
      />
    )
  /** 열린 서랍. 폭이 넓어져 패널이 고정되면 닫아, 다시 좁아져도 저절로 열리지 않는다. */
  const [drawer, setDrawer] = useState<'left' | 'right'>()
  const closeDrawer = useCallback(() => setDrawer(undefined), [])
  if (drawer && layout[drawer] === 'docked') setDrawer(undefined)

  const caller = useRef<HTMLElement | null>(null)
  const showPanel = (side: 'left' | 'right') => {
    if (layout[side] === 'drawer') {
      caller.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setDrawer(side)
    } else {
      fold(side, false)
      closeDrawer()
    }
  }
  const hidePanel = (side: 'left' | 'right') => {
    if (layout[side] === 'drawer') closeDrawer()
    else fold(side, true)
    const opener = layout[side] === 'drawer' ? caller.current : null
    requestAnimationFrame(() => {
      if (opener?.isConnected && opener !== document.body) opener.focus()
      else document.querySelector<HTMLButtonElement>(`[data-opener="${side}"]`)?.focus()
    })
  }
  const selectTarget = useCallback(
    (at?: WorktreeRef) => {
      if (at && store.hasWorktree(at) && workspaceKey(at) !== workspaceKey(store.get().selectedWorktree))
        store.selectWorktree(at)
    },
    [store],
  )
  useEffect(() => store.start(), [store])
  /** 패널에서 탭을 여는 동작. 서랍이면 가운데가 보이게 닫는다(이미 보던 탭을 다시 골라도). */
  const opening =
    <A extends unknown[]>(open: (...args: A) => void) =>
    (...args: A) => {
      open(...args)
      closeDrawer()
    }

  const activateTab = useCallback(
    (id: string) => {
      const at = tabTarget(store.get(), id)
      if (at && store.hasWorktree(at) && workspaceKey(at) !== workspaceKey(store.get().selectedWorktree))
        store.selectWorktree(at)
      store.activate(id)
    },
    [store],
  )

  /** 고른 워크트리(없으면 마지막으로 고른 워크트리)에 새 터미널 탭을 연다. */
  const newTerminal = () => {
    setMenuOpen(false)
    const ref = store.get().selectedWorktree
    if (!ref) return store.notify(new Error(t('menu.noWorktree')))
    void store.openTerminal(ref, worktreeTitle(store, ref)).catch(store.notify)
  }

  const newBrowser = () => {
    setMenuOpen(false)
    void store.openBrowser().catch((e: unknown) => store.notify(new Error(browserErrorText(e, t))))
  }

  // 데스크톱 앱 메뉴 명령. ⌘W는 활성 탭을 닫고, 탭이 없으면 창을 닫는다(앱은 트레이에 남음).
  useEffect(() =>
    window.pitter?.onCommand?.((cmd) => {
      if (cmd === 'new-terminal') return newTerminal()
      if (cmd === 'new-browser') return newBrowser()
      if (cmd === 'reopen-tab')
        return void store.reopenBrowser().catch((e: unknown) => store.notify(new Error(browserErrorText(e, t))))
      if (cmd === 'settings') return openSettings()
      if (cmd === 'quick-move') return openMove()
      // 좁은 화면에서도 쓰므로 main.tsx가 맡는다.
      if (cmd !== 'close-tab') return
      if (channels && overview) {
        if (rooms.thread) rooms.reply(undefined)
        else setOverview(false)
        return
      }
      const active = store.get().activeTabId
      const tab = store.get().tabs.find((x) => x.id === active)
      // 나눈 터미널은 지금 칸부터 닫는다.
      const pane = tab?.kind === 'terminal' && tab.panes.length > 1 ? shownPane(tab) : undefined
      if (pane) store.leavePane(tab!.id, pane)
      else if (active) store.requestClose(active)
      else window.close()
    }),
  )

  const launchShortcut = async (requested?: string) => {
    const ref = store.get().selectedWorktree
    if (!ref) return store.notify(new Error(t('menu.noWorktree')))
    if (offline) return store.notify(new Error(t('panel.offline')))
    const choices = await store.client.settings.launch(ref.hostId)
    const state = store.get()
    if (
      workspaceKey(state.selectedWorktree) !== workspaceKey(ref) ||
      !store.hasWorktree(ref) ||
      state.disconnected ||
      document.querySelector('[role="dialog"]:not(aside[data-region])')
    )
      return
    const agent = requested ?? choices.defaultAgent
    if (!agent || agent === 'blank') return setMenuOpen(true)
    const row = choices.agents.find((a) => a.id === agent)
    if (!row?.enabled || !state.agentsAvailable[ref.hostId]?.includes(agent))
      return store.notify(new Error(t('settings.agentKeyUnavailable', { name: row?.name ?? agent })))
    setMenuOpen(false)
    await store.launchAgent(ref, agent, usage.settings)
  }
  const spaces = useMemo(
    () =>
      worktreeOptions(hosts, trees).map(({ hostId, worktreeId, host, repo, w }) => ({
        hostId,
        worktreeId,
        name: repo.name === w.displayName ? repo.name : repo.name + ' / ' + w.displayName,
        host: host.name,
        label: `${host.name} · ${repo.name} · ${w.displayName}`,
      })),
    [hosts, trees],
  )
  const [board, setBoard] = useState(false)
  const bindings = useBindings()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || settingsAt) return
      if (e.shiftKey && (e.code === 'KeyG' || e.code === 'KeyF')) {
        const el = e.target as Element
        const pane = el.closest?.('[data-terminal-pane]')
        if (
          pane &&
          !el.closest('.terminal-chat') &&
          (e.code === 'KeyF' || pane.querySelector('[data-terminal-search]'))
        )
          return
      }
      const pressed = chord(e)
      if (!pressed) return
      if (pressed === quickMoveKey()) {
        if (active?.kind === 'screen' && (e.target as Element)?.closest?.('main')) return
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat) openMove()
        return
      }
      const action = actions.find((k) => scopeOf(k) === 'global' && matchesKey(k, bindings[k] ?? '', pressed))
      if ((action === 'browserTab' || action === 'browserSplit') && !window.pitter?.browser) return
      if (action === 'browserSplit' && (!active || !['terminal', 'file', 'agent'].includes(active.kind))) return
      if (
        action &&
        who?.kind === 'device' &&
        (action === 'pluginSettings' || action === 'agentDefaultTab' || isAgentKey(action))
      )
        return
      if (action === 'newSimulator' && !simulatorEnabled) return
      if (!action || ((action === 'git' || action === 'checks') && !supportsGit)) return
      const target = e.target instanceof Element ? e.target : null
      if (target?.closest('[data-screen-pane]') || document.querySelector('[role="dialog"]:not(aside[data-region])'))
        return
      if (
        target?.closest('.xterm') &&
        usage.settings.terminalShortcutPolicy === 'terminal-first' &&
        !['prevTerminal', 'nextTerminal', 'equalize'].includes(action)
      )
        return
      if (
        !navigator.platform.startsWith('Mac') &&
        ['Control+KeyP', 'Control+KeyB', 'Control+KeyL'].includes(pressed) &&
        (target?.closest('.xterm') || (usage.settings.editorKeybindings === 'vim' && target?.closest('.cm-editor')))
      )
        return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      const current = tabs.find((tab) => tab.id === activeTabId)
      if (isAgentKey(action) || action === 'agentDefaultTab') {
        void launchShortcut(isAgentKey(action) ? agentId(action) : undefined).catch(store.notify)
        return
      }
      const activate = (id: string) => {
        selectTarget(tabTarget(store.get(), id))
        store.activate(id)
      }
      switch (action) {
        case 'quickMove':
          return openMove()
        case 'taskBoard':
          return setBoard(true)
        case 'pluginSettings':
          return openSettings('plugins')
        case 'browserTab':
          return newBrowser()
        case 'browserSplit':
          setMenuOpen(false)
          void store
            .openBrowser('about:blank', { background: false, split: true })
            .catch((e: unknown) => store.notify(new Error(browserErrorText(e, t))))
          return
        case 'moveTabLeft':
        case 'moveTabRight': {
          if (!current) return
          const right = action === 'moveTabRight'
          const other = tabs[tabs.indexOf(current) + (right ? 1 : -1)]
          if (other) store.moveTab(current.id, other.id, right)
          return
        }
        case 'tabIndex': {
          const tab = tabs[Number(e.code.slice(-1)) - 1]
          if (tab) activate(tab.id)
          return
        }
        case 'spaceUp':
        case 'spaceDown':
        case 'spaceIndex': {
          const list = spaces.filter((s) => hosts.some((h) => h.id === s.hostId && h.state === 'connected'))
          if (!list.length) return
          const i = list.findIndex((s) => workspaceKey(s) === workspaceKey(selected))
          const index =
            action === 'spaceIndex'
              ? Number(e.code.slice(-1)) - 1
              : action === 'spaceDown'
                ? (i + 1) % list.length
                : ((i < 0 ? 0 : i) + list.length - 1) % list.length
          const at = list[index]
          if (at) store.selectWorktree({ hostId: at.hostId, worktreeId: at.worktreeId })
          return
        }
        case 'newTerm':
          return newTerminal()
        case 'openSettings':
          return openSettings()
        case 'newMenu':
          return setMenuOpen((v) => !v)
        case 'newSimulator':
          return launchSimulator('auto')
        case 'closeTab':
          if (current) store.leaveTab(current.id)
          return
        case 'splitRight':
          if (current?.kind === 'terminal') void store.splitRight(current.id)
          return
        case 'equalize':
          if (current?.kind === 'terminal')
            store.resizePanes(
              current.id,
              current.panes.map(() => 1 / current.panes.length),
            )
          return
        case 'findFile':
        case 'findText':
          if (offline) store.notify(new Error(t('panel.offline')))
          else if (store.get().selectedWorktree) setFinding(action === 'findFile' ? 'name' : 'text')
          else store.notify(new Error(t('menu.noWorktree')))
          return
        case 'agents':
        case 'spaces':
          setLeftTab(action)
          showPanel('left')
          return
        case 'toggleLeft':
        case 'toggleRight': {
          const side = action === 'toggleLeft' ? 'left' : 'right'
          if (docked(side) || drawer === side) hidePanel(side)
          else showPanel(side)
          return
        }
        case 'checks':
        case 'git':
        case 'tickets':
        case 'files':
          setRightTab(action)
          showPanel('right')
          return
        default: {
          const list = action.endsWith('Terminal')
            ? tabs.filter((tab) => tab.kind === 'terminal')
            : action.endsWith('Kind')
              ? tabs.filter((tab) => tab.kind === current?.kind)
              : tabs
          const index = list.findIndex((tab) => tab.id === activeTabId)
          const next = action.startsWith('next')
          const tab =
            list[index < 0 ? (next ? 0 : list.length - 1) : (index + (next ? 1 : -1) + list.length) % list.length]
          if (tab) activate(tab.id)
        }
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  const openTerminals = useMemo(
    () => tabs.reduce((n, tab) => n + (tab.kind === 'terminal' ? tab.panes.length : 0), 0),
    [tabs],
  )
  const drafts = usePitter(store, (s) => s.drafts)
  const unsavedTabs = Object.keys(drafts).filter((id) => unsaved(drafts[id]))
  const assistant = usePitter(store, (s) => s.assistant)
  const workAgents = useMemo(
    () =>
      assistant
        ? {
            ...agents,
            [assistant.hostId]: (agents[assistant.hostId] ?? []).filter((s) => s.sessionId !== assistant.sessionId),
          }
        : agents,
    [agents, assistant],
  )
  const allSessions = useMemo(() => Object.values(agents).flat(), [agents])
  const browserPages = usePitter(store, (s) => s.browserPages)
  const browserSpaces = usePitter(store, (s) => s.browserSpaces)
  const waiting = browserSpaces.filter((s) => s.state === 'waiting')
  const needsYou = allSessions.filter((s) => s.status === 'attention').length + waiting.length
  useOpenSpace(store, closeDrawer)
  const teams = usePitter(store, (s) => s.teams)
  const members = usePitter(store, (s) => s.members)
  /** 팀원 설정 대화상자: 팀원 id, 새 팀원이면 'new'. */
  const [editing, setEditing] = useState<string>()
  /** 팀 대화상자: 'new' 또는 팀 id. */
  const [teamAt, setTeamAt] = useState<string>()
  const tickets = usePitter(store, (s) => s.tickets)
  const workflows = usePitter(store, (s) => s.workflows)
  const runs = usePitter(store, (s) => s.runs)
  const editor = usePitter(store, (s) => s.editor)
  const flow = editor ? workflows.find((w) => w.id === editor.workflowId) : undefined
  /** 티켓 대화상자: 티켓 id, 또는 새 티켓의 처음 상태. */
  const [ticketAt, setTicketAt] = useState<{ id?: string; status?: TicketStatus }>()
  const [calendar, setCalendar] = useState(false)
  const [videos, setVideos] = useState(false)
  const scenesReady = usePitter(store, (s) => s.scenesReady)
  const startTicket = (id: string) => {
    const r = store.startTicket(id)
    if (r === 'no-assignee') store.notify(new Error(t('ticket.noAssignee')))
    else if (r === 'busy') store.notify(new Error(t('ticket.busy')))
    else if (r === 'no-worktree') store.notify(new Error(t('menu.noWorktree')))
    else {
      setBoard(false)
      closeDrawer()
    }
  }
  const floating = useFloatingWorkspace(
    store,
    spaces.filter((s) => hosts.some((h) => h.id === s.hostId && h.state === 'connected')),
    tabs,
    activeTabId,
    selected,
    () => openSettings('floating'),
  )
  const paired = usePitter(store, (s) => s.browserBeside)
  const overlay = who?.kind !== 'device' ? floating.shown : undefined
  const beside =
    !overlay && paired && (paired.source === activeTabId || paired.browser === activeTabId) ? paired : undefined
  const visibleTabs = new Set([activeTabId, overlay?.behind, beside?.browser, beside?.source])
  const spaceLabel = (at: WorktreeRef) => spaces.find((s) => workspaceKey(s) === workspaceKey(at))?.label ?? ''
  const openMember = (id: string) => {
    if (store.openMember(id) === 'no-worktree') store.notify(new Error(t('menu.noWorktree')))
  }
  /** Needs you 알약: 나를 기다리는 첫 세션이나 공간을 연다. */
  const openNeedsYou = () => {
    const s = allSessions.find((x) => x.status === 'attention')
    if (s) {
      selectTarget({ hostId: s.hostId, worktreeId: s.worktreeId })
      store.attachAgent(s.hostId, s.sessionId)
    } else if (waiting[0]) store.openSpace(waiting[0].id)
  }
  const chats = useMemo(() => {
    const rank = (s: AgentSummary) => (s.status === 'attention' ? 0 : s.status === 'working' ? 1 : 2)
    return Object.values(workAgents)
      .flat()
      .sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt)
  }, [workAgents])
  const agentStatus = useMemo(() => {
    const out: Record<string, AgentStatus> = {}
    for (const tab of tabs) {
      const status = tabStatus(tab, agents)
      if (status) out[tab.id] = status
    }
    return out
  }, [tabs, agents])
  const startAgent = (agent: string) => {
    setMenuOpen(false)
    const ref = store.get().selectedWorktree
    if (!ref) return store.notify(new Error(t('menu.noWorktree')))
    void store.launchAgent(ref, agent, usage.settings).catch(store.notify)
  }
  const channel = spaces.find((s) => workspaceKey(s) === workspaceKey(selected))
  const [previousTab, setPreviousTab] = useState(activeTabId)
  if (previousTab !== activeTabId) {
    setPreviousTab(activeTabId)
    setOverview(false)
  }
  const talking = channels && conversation && overview
  const feed = channels && (overview || !active)
  const openRoom = (id: string) => {
    rooms.open(id)
    setConversation(true)
    setOverview(true)
    setFilter('')
    closeDrawer()
  }
  const [editRequest, setEditRequest] = useState<{ id: string; text: string }>()
  const roomProps = {
    requestEdit: (id: string, text: string) => {
      setEditRequest({ id, text })
      store.selectProcess(id)
    },
    workflows,
    openProcess: store.selectProcess,
    openTeamFlow: (id: string) => void store.openWorkflow('team', id).catch(() => {}),
    teams,
    editTeam: setTeamAt,
    skills: store.client.channels.skills,
    tools: store.client.botTools,
    updateInstructions: (id: string, instructions: string) => store.patchMember(id, { instructions }),
    rooms,
    members,
    spaces,
    selected,
    openRoom,
    editMember: setEditing,
    choose: ({ hostId, worktreeId }: WorktreeRef) => store.selectWorktree({ hostId, worktreeId }),
    openSession: (s: WorktreeRef & { sessionId: string }) => {
      selectTarget({ hostId: s.hostId, worktreeId: s.worktreeId })
      store.attachAgent(s.hostId, s.sessionId)
      setOverview(false)
      closeDrawer()
    },
  }
  useLayoutEffect(() => {
    if (channels && activeTabId) selectTarget(tabTarget(store.get(), activeTabId))
  }, [activeTabId, channels, store, selectTarget])
  const chooseChannel = (at: WorktreeRef, a?: AgentSummary) => {
    store.selectWorktree({ hostId: at.hostId, worktreeId: at.worktreeId })
    setConversation(false)
    setOverview(!a)
    if (a) store.attachAgent(a.hostId, a.sessionId)
    setFilter('')
    closeDrawer()
  }
  const openChannels = () => {
    setLeftTab('spaces')
    showPanel('left')
  }
  const toggleChannels = () => {
    closeDrawer()
    setFilter('')
    rooms.edit(undefined)
    if (!channels) {
      setLeftTab('spaces')
      if (layout.left === 'drawer') setDrawer('left')
    }
    if (channels && overview && active) selectTarget(tabTarget(store.get(), active.id))
    setOverview(!channels)
    setConversation(true)
    setChannels(!channels)
  }
  const remoteConnected = hosts.filter((h) => !h.isLocal && h.state === 'connected').length
  const hasLocal = hosts.some((h) => h.isLocal)
  const localName = t('host.thisMac')
  const connectLocal = () => store.addLocalHost(localName).catch(store.notify)

  return (
    <div
      className={channels ? 'kr ch-mode' : 'kr'}
      data-rail-auto={usage.settings.appRailAutoHide || undefined}
      style={{
        position: 'relative',
        height: appHeight(inset),
        boxSizing: 'border-box',
        // 홈 화면에 설치한 태블릿에서 상태 표시줄·홈 표시줄에 가리지 않게 한다. 맥 창에서는 0이다.
        paddingTop: 'env(safe-area-inset-top)',
        paddingRight: 'env(safe-area-inset-right)',
        paddingBottom: inset ? 0 : 'env(safe-area-inset-bottom)',
        paddingLeft: 'env(safe-area-inset-left)',
        display: 'flex',
        flexDirection: 'column',
        fontFamily: UI_FONT,
        color: 'var(--text)',
        background: 'var(--bg)',
        fontSize: 'var(--app-size, 13px)',
      }}
    >
      {channels && (
        <div className="ch-top titlebar">
          <label>
            <SearchIcon size={17} />
            <input
              type="search"
              aria-label={t('channel.search')}
              placeholder={t('channel.search')}
              value={filter}
              onFocus={(e) => {
                const input = e.currentTarget
                openChannels()
                if (layout.left === 'drawer') requestAnimationFrame(() => input.focus())
              }}
              onChange={(e) => {
                setFilter(e.target.value)
                openChannels()
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setFilter('')
              }}
            />
          </label>
          <button onClick={toggleChannels}>{t('channel.classic')}</button>
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <AppRail
          showTasksButton={usage.settings.showTasksButton}
          onPlugins={
            who?.kind !== 'device' && usage.settings.showPluginsButton ? () => openSettings('plugins') : undefined
          }
          onAutomations={
            who?.kind !== 'device' && usage.settings.showAutomationsButton
              ? () => openSettings('automations')
              : undefined
          }
          showMobileButton={usage.settings.showMobileButton}
          autoHide={usage.settings.appRailAutoHide}
          channels={channels}
          toggleChannels={toggleChannels}
          panel={docked('left') || drawer === 'left' ? leftTab : undefined}
          needsYou={needsYou}
          onPanel={(panel) => {
            setLeftTab(panel)
            showPanel('left')
          }}
          onNeedsYou={opening(() => {
            setOverview(false)
            openNeedsYou()
          })}
          onBoard={() => setBoard(true)}
          onCalendar={() => setCalendar(true)}
          onVideos={() => setVideos(true)}
          onPhone={() => setRemoteOpen(true)}
          onSettings={() => openSettings()}
          onMove={() => setMoving(true)}
        />
        {/* 서랍은 레일을 덮지 않는다. */}
        <div style={{ position: 'relative', flex: 1, minWidth: 0, display: 'flex' }}>
          {(docked('left') || drawer === 'left') && (
            <SidePanel
              side="left"
              mode={layout.left}
              open={drawer === 'left'}
              width={panels.widths.left}
              label={t('panel.left')}
              onClose={() => hidePanel('left')}
            >
              {channels && leftTab === 'spaces' ? (
                <>
                  <Channels
                    spaces={spaces}
                    chats={chats}
                    agents={workAgents}
                    members={members}
                    toolWaiting={toolWaiting}
                    query={filter}
                    selected={selected}
                    active={
                      !feed && active?.kind === 'agent' ? JSON.stringify([active.hostId, active.sessionId]) : undefined
                    }
                    close={() => hidePanel('left')}
                    add={() => setEditing('new')}
                    onSelect={chooseChannel}
                    rooms={rooms}
                    talking={talking}
                    openRoom={openRoom}
                    onMember={(id) => openRoom('dm:' + id)}
                  />
                  {!hosts.length && (
                    <NoHosts onConnectLocal={() => void connectLocal()} onAdd={() => setAdding(true)} />
                  )}
                </>
              ) : (
                <>
                  <BrandRow
                    showName={usage.settings.showTitlebarAppName}
                    version={window.pitter?.appVersion && version}
                    label={t('panel.closeLeft')}
                    onClose={() => hidePanel('left')}
                  />
                  <div className="workspace-heading">
                    <h2>
                      {leftTab === 'agents' ? t('left.agents') : t('left.spaces')}{' '}
                      <span>{leftTab === 'agents' ? members.length + 1 : hosts.length}</span>
                    </h2>
                    {leftTab === 'agents' ? (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                        <button
                          aria-label={t('left.newTeam')}
                          title={t('left.newTeam')}
                          onClick={() => setTeamAt('new')}
                          style={{
                            width: 24,
                            height: 24,
                            borderRadius: 6,
                            color: 'var(--muted)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <PersonPlusIcon size={15} />
                        </button>
                        <button
                          aria-label={t('left.addMember')}
                          title={t('left.addMember')}
                          onClick={() => setEditing('new')}
                          style={{ width: 24, height: 24, borderRadius: 6, color: 'var(--muted)', fontSize: 16 }}
                        >
                          +
                        </button>
                      </span>
                    ) : leftTab === 'spaces' ? (
                      <span style={{ display: 'flex', alignItems: 'center' }}>
                        <button
                          aria-label={t('left.addSpace')}
                          title={t('left.addSpace')}
                          onClick={() => setAdding(true)}
                          style={{ width: 24, height: 24, borderRadius: 6, color: 'var(--muted)', fontSize: 16 }}
                        >
                          +
                        </button>
                      </span>
                    ) : null}
                  </div>
                  {leftTab === 'agents' ? (
                    <AgentsPanel
                      defaultBot={<DefaultBotRow store={store} onEdit={() => setEditing(ASSISTANT_ID)} />}
                      agents={workAgents}
                      teams={teams}
                      members={members}
                      spaces={browserSpaces}
                      onSpace={opening(store.openSpace)}
                      onMember={opening(openMember)}
                      onEditMember={setEditing}
                      onEditTeam={setTeamAt}
                      onTeamWorkflow={(id) => void store.openWorkflow('team', id).catch(() => {})}
                      onMemberWorkflow={(id) => void store.openWorkflow('member', id).catch(() => {})}
                      onNewTeam={() => setTeamAt('new')}
                      onNewMember={() => setEditing('new')}
                    />
                  ) : (
                    <SpacesTree
                      memory={treeMemory}
                      empty={<NoHosts onConnectLocal={() => void connectLocal()} onAdd={() => setAdding(true)} />}
                      hosts={hosts}
                      trees={trees}
                      agents={workAgents}
                      spaces={browserSpaces}
                      onSpace={opening(store.openSpace)}
                      onOpenAgent={opening((host: string, id: string) => {
                        const a = agents[host]?.find((a) => a.sessionId === id)
                        if (a) selectTarget({ hostId: host, worktreeId: a.worktreeId })
                        store.attachAgent(host, id)
                      })}
                      selected={selected}
                      onSelectWorktree={store.selectWorktree}
                      onNewWorktree={setNewIn}
                      onWorktreeMenu={(at, x, y, keyboard) => {
                        const wt = trees[at.hostId]?.flatMap((r) => r.worktrees).find((w) => w.id === at.worktreeId)
                        if (!wt) return
                        const items: MenuItem[] = [
                          {
                            label: t(wt.pinned ? 'settings.unpinWorkspace' : 'settings.pinWorkspace'),
                            run: () => {
                              void store.client.worktrees.pin(at.hostId, at.worktreeId, !wt.pinned).catch(store.notify)
                            },
                          },
                        ]
                        if (!wt.isMain) items.push({ label: t('wt.remove'), danger: true, run: () => setRemoving(at) })
                        setCtx({ items, x, y, keyboard: !!keyboard })
                      }}
                      onOpenTerminal={opening((hostId: string, terminalId: string, title: string) => {
                        selectTarget(worktreeOf(store.get(), hostId, terminalId))
                        store.attachTerminal(hostId, terminalId, title)
                      })}
                      onNewTerminal={opening((ref: WorktreeRef) => {
                        store.selectWorktree(ref)
                        void store.openTerminal(ref, worktreeTitle(store, ref))
                      })}
                    />
                  )}
                </>
              )}
            </SidePanel>
          )}
          {grip('left')}
          <main
            data-region="center"
            style={{
              flex: '1 1 560px',
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
              background: 'var(--bg)',
            }}
          >
            <TabKeys
              store={store}
              onActivate={(id) => {
                setOverview(false)
                activateTab(id)
              }}
            />
            {talking && <RoomView key={rooms.roomId} {...roomProps} />}
            {channels && !talking && (
              <div className="ch-head">
                {rooms.roomId && (
                  <button
                    title={t('room.back')}
                    onClick={() => {
                      setConversation(true)
                      setOverview(true)
                    }}
                  >
                    ← {rooms.room?.name ?? members.find((m) => m.id === rooms.dmId)?.name}
                  </button>
                )}
                <button
                  className="ch-title"
                  onClick={() => {
                    setConversation(false)
                    if (channel) setOverview(true)
                    else openChannels()
                  }}
                  title={channel?.label ?? t('channel.channels')}
                >
                  {channel?.name ?? t('room.resources')}
                </button>
                {channel && (
                  <>
                    <button
                      onClick={() => {
                        setRightTab('files')
                        showPanel('right')
                      }}
                      title={t('right.files')}
                    >
                      <FileIcon size={16} />
                      <span>{t('right.files')}</span>
                    </button>
                    {supportsGit && (
                      <button
                        onClick={() => {
                          setRightTab('git')
                          showPanel('right')
                        }}
                        title="Git"
                      >
                        <BranchIcon size={16} />
                        <span>Git</span>
                      </button>
                    )}
                    <button onClick={newTerminal} title={t('menu.terminal')}>
                      <TerminalIcon size={16} />
                      <span>{t('menu.terminal')}</span>
                    </button>
                  </>
                )}
              </div>
            )}
            {!talking && (
              <TabRow
                onKeepFile={usage.settings.editorPreviewTabsEnabled ? store.keepFile : undefined}
                bells={bells}
                renaming={renaming}
                onRenameStart={(id) => renamable(tabs.find((x) => x.id === id)) && setRenaming(id)}
                onRename={(id, title) => {
                  setRenaming(undefined)
                  const tab = tabs.find((x) => x.id === id)
                  if (title !== undefined && tab?.kind === 'terminal')
                    void store.renameTerminal(tab.panes[0]!, title).catch(store.notify)
                }}
                onMove={store.moveTab}
                tabs={tabs}
                members={members}
                activeTabId={feed ? undefined : activeTabId}
                onActivate={(id) => {
                  setOverview(false)
                  activateTab(id)
                }}
                onClose={store.requestClose}
                onNewTab={() => setMenuOpen((o) => !o)}
                hostNames={Object.fromEntries(hosts.map((h) => [h.id, h.name]))}
                agentStatus={agentStatus}
                unsaved={unsavedTabs}
                site={{ api: store.client.browser, pages: browserPages }}
                onMute={(id, on) => void store.client.browser.act(id, { do: 'mute', on }).catch(store.notify)}
                onContextMenu={(id, x, y) => {
                  const tab = tabs.find((tb) => tb.id === id)
                  const items = tab
                    ? tabMenuItems(store, tab, t, tab.kind === 'terminal' ? shownPane(tab) : undefined)
                    : []
                  if (tab?.kind === 'file' && tab.preview && usage.settings.editorPreviewTabsEnabled)
                    items.unshift({ label: t('tabs.keepFile'), run: () => store.keepFile(id) })
                  if (tab?.kind === 'terminal') {
                    if (tab.panes.length > 1)
                      items.unshift(
                        {
                          label: t('tabs.equalize'),
                          run: () => store.equalizePanes(tab.id),
                        },
                        {
                          label: t(tab.zoomed ? 'tabs.unzoom' : 'tabs.zoom'),
                          shortcut: paneHint('zoom'),
                          run: () => store.togglePaneZoom(tab.id),
                        },
                      )
                    items.unshift(
                      {
                        label: t('tabs.splitRight'),
                        shortcut: paneHint('right'),
                        run: () => void store.splitRight(tab.id).catch(store.notify),
                      },
                      {
                        label: t('tabs.splitDown'),
                        shortcut: paneHint('down'),
                        run: () => void store.splitPane(tab.id, 'down').catch(store.notify),
                      },
                    )
                  }
                  if (renamable(tab)) items.unshift({ label: t('tabs.rename'), run: () => setRenaming(id) })
                  items.unshift({
                    label: t(tab?.pinned ? 'tabs.unpin' : 'tabs.pin'),
                    run: () => store.pinTab(id, !tab?.pinned),
                  })
                  const at = tabs.findIndex((x) => x.id === id)
                  const mac = navigator.platform.startsWith('Mac')
                  items.push(
                    {
                      label: t('tabs.closeOthers'),
                      line: items.length > 0,
                      disabled: !tabs.some((x) => x.id !== id && !x.pinned),
                      run: () => store.closeTabs(tabs.filter((x) => x.id !== id).map((x) => x.id)),
                    },
                    {
                      label: t('tabs.closeRight'),
                      disabled: !tabs.slice(at + 1).some((x) => !x.pinned),
                      run: () => store.closeTabs(tabs.slice(at + 1).map((x) => x.id)),
                    },
                    {
                      label: t('tabs.reopen'),
                      shortcut: mac ? '⌘⇧T' : 'Ctrl+Shift+T',
                      run: () => void store.reopenTab().catch(store.notify),
                    },
                  )
                  setCtx({ items, x, y, tab: id })
                }}
                menu={
                  menuOpen ? (
                    <NewTabMenu
                      onTerminal={newTerminal}
                      // 시뮬레이터는 이 컴퓨터의 것만 열므로 Windows 앱에는 두지 않는다.
                      onSimulator={simulatorEnabled ? () => launchSimulator('auto') : undefined}
                      chooseSimulator={
                        simulatorEnabled && preferred(emulator) ? () => launchSimulator('manual') : undefined
                      }
                      onBrowser={window.pitter?.browser ? newBrowser : undefined}
                      screens={screenHosts(hosts)}
                      onScreen={(hostId) => {
                        setMenuOpen(false)
                        store.openScreen(hostId)
                      }}
                      onLogs={
                        who?.kind !== 'device'
                          ? () => {
                              setMenuOpen(false)
                              store.openLog({ kind: 'app' }, t('logs.app'))
                            }
                          : undefined
                      }
                      onScenes={
                        scenesReady
                          ? () => {
                              setMenuOpen(false)
                              store.openScene(undefined, t('scene.list'))
                            }
                          : undefined
                      }
                      available={selected ? (agentsAvailable[selected.hostId] ?? []) : []}
                      onStartAgent={startAgent}
                      spaces={spaces}
                      space={selected}
                      onSpace={(ref) => store.selectWorktree(ref)}
                      chats={chats}
                      onAttach={(s) => {
                        setMenuOpen(false)
                        if (channels) chooseChannel(s, s)
                        else store.attachAgent(s.hostId, s.sessionId)
                      }}
                    />
                  ) : null
                }
                onMenuDismiss={closeMenu}
                start={
                  !docked('left') && (
                    <PanelButton side="left" label={t('panel.openLeft')} onClick={() => showPanel('left')} />
                  )
                }
                end={
                  <>
                    {!docked('right') && (
                      <PanelButton side="right" label={t('panel.openRight')} onClick={() => showPanel('right')} />
                    )}
                  </>
                }
                atLeft={!docked('left')}
                atRight={!docked('right')}
              />
            )}
            {feed && !talking && (
              <ThreadFeed
                chats={chats}
                members={members}
                spaces={spaces}
                selected={selected}
                onSelect={chooseChannel}
                create={() => setMenuOpen(true)}
              />
            )}
            {!channels && tabs.length === 0 && (
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 10,
                  color: 'var(--muted)',
                }}
              >
                <span>{t('tabs.none')}</span>
                <button
                  onClick={() => setMenuOpen(true)}
                  style={{
                    height: 34,
                    padding: '0 14px',
                    borderRadius: 8,
                    border: '1px solid var(--line2)',
                    color: 'var(--text)',
                  }}
                >
                  {t('tabs.open')}
                </button>
              </div>
            )}
            <div
              data-browser-split={beside ? 'true' : undefined}
              style={{ display: feed || !tabs.length ? 'none' : 'flex', minWidth: 0, minHeight: 0, flex: 1 }}
            >
              {tabs.map((tab) => (
                <div
                  key={tab.id}
                  data-tab-panel={tab.id}
                  onPointerDownCapture={() => {
                    if (beside && tab.id !== activeTabId) store.activate(tab.id)
                  }}
                  inert={tab.id === overlay?.behind && tab.id !== activeTabId}
                  className={overlay?.id === tab.id ? 'float-panel' : undefined}
                  style={{
                    flex: 1,
                    minHeight: 0,
                    minWidth: 0,
                    order: tab.id === beside?.browser ? 1 : 0,
                    borderLeft: tab.id === beside?.browser ? '1px solid var(--line2)' : undefined,
                    display: visibleTabs.has(tab.id) ? 'flex' : 'none',
                  }}
                >
                  {overlay?.id === tab.id ? floating.header : null}
                  <Sender.Provider
                    value={
                      channels && tab.kind === 'agent'
                        ? {
                            agent: tab.agent,
                            member: members.find(
                              (m) =>
                                m.id === (tab.memberId ?? roomOwners.get(JSON.stringify([tab.hostId, tab.sessionId]))),
                            ),
                          }
                        : null
                    }
                  >
                    <ReviewContext.Provider
                      value={
                        who?.kind === 'device'
                          ? undefined
                          : (item) => {
                              setPluginReview(item)
                              openSettings('plugins')
                            }
                      }
                    >
                      {renderTab?.(tab, !feed && (tab.id === activeTabId || tab.id === beside?.browser))}
                    </ReviewContext.Provider>
                  </Sender.Provider>
                </div>
              ))}
            </div>
          </main>
          {grip('right')}
          {(docked('right') || drawer === 'right') && (
            <SidePanel
              side="right"
              mode={layout.right}
              open={drawer === 'right'}
              width={panels.widths.right}
              label={t('panel.right')}
              onClose={() => hidePanel('right')}
            >
              <div className="titlebar-controls" />
              <RightToolBar
                supportsGit={supportsGit}
                active={rightTab}
                onPick={setRightTab}
                onClose={() => hidePanel('right')}
                gitBadge={gitBadge}
                tickets={tickets.filter((k) => k.status !== 'done').length}
                title={rightTab === 'tickets' ? t('right.tickets') : targetName || t('git.noWorktree')}
              >
                {rightTab === 'tickets' ? (
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <button
                      aria-label={t('ticket.new')}
                      title={t('ticket.new')}
                      onClick={() => setTicketAt({})}
                      style={{
                        width: 28,
                        height: 26,
                        borderRadius: 6,
                        border: '1px solid var(--line2)',
                        color: 'var(--text3)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <PlusIcon size={15} />
                    </button>
                  </span>
                ) : rightTab === 'files' ? (
                  <span style={{ display: 'flex', alignItems: 'center' }}>
                    <button
                      title={t('panel.collapse')}
                      aria-label={t('panel.collapse')}
                      disabled={!selected || offline || !folders[0].size}
                      onClick={() => folders[1](new Set())}
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        aria-hidden
                      >
                        <path d="M2 3l2 2 2-2M2 13l2-2 2 2M8 4h6M8 12h6M2 8h12" />
                      </svg>
                    </button>
                    <button
                      title={t('panel.refresh')}
                      aria-label={t('panel.refresh')}
                      disabled={!selected || offline}
                      onClick={() => setFilesRev((n) => n + 1)}
                    >
                      <RefreshIcon size={14} />
                    </button>
                    <button
                      aria-label={t('find.title')}
                      title={[
                        t('settings.findFile'),
                        displayKeys(bindings.findFile),
                        t('settings.findText'),
                        displayKeys(bindings.findText),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                      disabled={!selected || offline}
                      onClick={() => setFinding('name')}
                      style={headButton}
                    >
                      <SearchIcon size={14} />
                    </button>
                    <button
                      aria-label={t('files.new')}
                      title={t('files.new')}
                      disabled={!selected || offline}
                      onClick={() =>
                        selected && setFileTask({ at: selected, task: { op: 'new', path: '', folder: true } })
                      }
                      style={headButton}
                    >
                      <PlusIcon size={14} />
                    </button>
                    <button
                      title={t('panel.fileMore')}
                      aria-label={t('panel.fileMore')}
                      disabled={!selected || offline}
                      aria-haspopup="menu"
                      onClick={(e) => {
                        const b = e.currentTarget.getBoundingClientRect()
                        setCtx({
                          x: b.right,
                          y: b.bottom,
                          items: [
                            {
                              label: (showHidden ? '✓ ' : '') + t('panel.hidden'),
                              run: () => setShowHidden(!showHidden),
                            },
                            ...(supportsGit
                              ? [
                                  {
                                    label: (showIgnored ? '✓ ' : '') + t('panel.ignored'),
                                    run: () => setShowIgnored(!showIgnored),
                                  },
                                ]
                              : []),
                            ...(selected && currentFile
                              ? [{ label: t('panel.revealFile'), run: () => revealFile(selected, currentFile) }]
                              : []),
                          ],
                        })
                      }}
                    >
                      <DotsIcon size={15} />
                    </button>
                  </span>
                ) : rightTab === 'checks' ? null : (
                  <button
                    aria-label={t('panel.refresh')}
                    title={t('panel.refresh')}
                    disabled={!selected || offline}
                    onClick={git.refresh}
                  >
                    <RefreshIcon size={14} />
                  </button>
                )}
              </RightToolBar>
              <div className="tool-body" key={rightTab === 'tickets' ? rightTab : workspaceKey(selected) + rightTab}>
                {offline && rightTab !== 'tickets' ? (
                  <div role="status" style={{ padding: 16 }}>
                    {t('panel.offline')}
                  </div>
                ) : rightTab === 'files' ? (
                  <FilesPanel
                    client={store.client}
                    worktree={selected}
                    changes={git.status?.changes ?? []}
                    notify={store.notify}
                    rev={filesRev}
                    folders={folders}
                    showHidden={showHidden}
                    git={!!git.status}
                    showIgnored={showIgnored}
                    current={currentFile}
                    created={created?.key === workspaceKey(selected) ? created.path : undefined}
                    onRevealed={() => setCreated(undefined)}
                    onMenu={(path, folder, x, y, keyboard = false) =>
                      setCtx({ items: fileMenu(path, folder), x, y, keyboard })
                    }
                    {...(usage.settings.editorPreviewTabsEnabled
                      ? { onPreview: opening((path: string) => selected && store.previewFile(selected, path)) }
                      : {})}
                    onOpen={opening((path: string) => selected && store.openFile(selected, path))}
                  />
                ) : git.error && (rightTab === 'checks' || rightTab === 'git') ? (
                  <div role="alert" style={{ padding: 12, overflowWrap: 'anywhere' }}>
                    {git.error} <button onClick={git.refresh}>{t('compare.retry')}</button>
                  </div>
                ) : rightTab === 'checks' ? (
                  <div style={{ padding: 10 }}>
                    {selected && git.status ? (
                      <ReviewBar
                        key={workspaceKey(selected)}
                        store={store}
                        worktree={selected}
                        git={git}
                        status={git.status}
                        checksOnly
                        commitField={COMMIT_FIELD}
                        onOpened={closeDrawer}
                      />
                    ) : (
                      t(selected ? 'git.loading' : 'git.noWorktree')
                    )}
                  </div>
                ) : rightTab === 'git' ? (
                  <GitPanel
                    client={store.client}
                    worktree={selected}
                    view={git}
                    review={
                      selected &&
                      ((view) => (
                        <ReviewTools
                          store={store}
                          worktree={selected}
                          git={view}
                          commitField={COMMIT_FIELD}
                          onOpened={closeDrawer}
                        />
                      ))
                    }
                    conflict={
                      selected &&
                      ((at) => <ConflictBar {...at} store={store} worktree={selected} onOpened={closeDrawer} />)
                    }
                    notify={store.notify}
                    onOpenDiff={opening(
                      (path: string, source: DiffSource) => selected && store.openFile(selected, path, source),
                    )}
                  />
                ) : (
                  <TicketsPanel
                    tickets={tickets}
                    members={members}
                    agents={agents}
                    spaces={browserSpaces}
                    onOpen={(id) => setTicketAt({ id })}
                  />
                )}
              </div>
            </SidePanel>
          )}
        </div>
      </div>
      {who?.kind !== 'device' && floating.corner}
      <StatusBar
        floating={who?.kind !== 'device' && floating.status}
        tools={
          <>
            <MachineTools
              client={store.client}
              hosts={hosts}
              checkUpdates={usage.loaded && usage.settings.checkAgentCliUpdates}
              openTerminals={openTerminals}
              notify={store.notify}
              onOpenUrl={(url, host) => void store.openBrowser(url, undefined, host).catch(store.notify)}
              nameOf={(hostId, worktreeId) => {
                const owner = trees[hostId]?.find((r) => r.worktrees.some((w) => w.id === worktreeId))
                const at = owner?.worktrees.find((w) => w.id === worktreeId)
                return owner && at && `${owner.name} / ${at.displayName}`
              }}
            />
            <TidyTool store={store} hosts={hosts} />
          </>
        }
        remoteConnected={remoteConnected}
        usage={primaryUsage(hosts, usage.usage)}
        updatedAt={usage.usageUpdatedAt}
        refreshing={usage.refreshing}
        onUsage={() => openSettings('ai')}
        onRefresh={usage.refreshUsage}
        onDaemons={() => openSettings('daemons')}
      />
      {channels && rooms.dialog && <RoomDialog {...roomProps} />}
      {editing === ASSISTANT_ID && (
        <AssistantDialog
          store={store}
          onClose={() => setEditing(undefined)}
          onConnectEngine={() => {
            setEditing(undefined)
            openSettings('ai')
          }}
        />
      )}
      {editing && editing !== ASSISTANT_ID && (
        <MemberDialog
          {...(editing !== 'new' && members.find((m) => m.id === editing)
            ? { member: members.find((m) => m.id === editing)! }
            : {})}
          teams={teams}
          memberTeams={editing === 'new' ? [] : teams.filter((x) => x.memberIds.includes(editing)).map((x) => x.id)}
          onSave={(d) =>
            editing === 'new' ? store.createMember({ ...d, model: d.model }) : store.patchMember(editing, d)
          }
          onDelete={() => store.deleteMember(editing)}
          onClose={() => setEditing(undefined)}
          onConnectEngine={() => {
            setEditing(undefined)
            openSettings('ai')
          }}
          onWorkflow={() => void store.openWorkflow('member', editing).catch(() => {})}
        />
      )}
      {calendar && <Schedule store={store} close={() => setCalendar(false)} openTicket={(id) => setTicketAt({ id })} />}
      {videos && <Videos store={store} close={() => setVideos(false)} />}
      {board && (
        <KanbanDialog
          tickets={tickets}
          members={members}
          agents={agents}
          onMove={(id, status, order) => void store.patchTicket(id, { status, order }).catch(() => {})}
          onOpen={(id) => setTicketAt({ id })}
          onNew={(status) => setTicketAt({ status })}
          onClose={() => setBoard(false)}
        />
      )}
      {ticketAt && (
        <TicketDialog
          key={ticketAt.id ?? 'new'}
          {...(ticketAt.id && tickets.find((k) => k.id === ticketAt.id)
            ? { ticket: tickets.find((k) => k.id === ticketAt.id)! }
            : {})}
          {...(ticketAt.status ? { status: ticketAt.status } : {})}
          gone={!!ticketAt.id && !tickets.some((k) => k.id === ticketAt.id)}
          members={members}
          spaces={browserSpaces}
          onSpace={(id) => {
            setBoard(false)
            closeDrawer()
            store.openSpace(id)
          }}
          onSave={(d) => (ticketAt.id ? store.patchTicket(ticketAt.id, d) : store.createTicket(d))}
          onDelete={() => (ticketAt.id ? store.deleteTicket(ticketAt.id) : Promise.resolve())}
          onStart={() => ticketAt.id && startTicket(ticketAt.id)}
          onClose={() => setTicketAt(undefined)}
        />
      )}
      {teamAt && (
        <TeamDialog
          {...(teamAt !== 'new' && teams.find((x) => x.id === teamAt)
            ? { team: teams.find((x) => x.id === teamAt)! }
            : {})}
          members={members}
          spaces={spaces}
          onNewMember={() => setEditing('new')}
          onSave={(d) => (teamAt === 'new' ? store.createTeam(d) : store.patchTeam(teamAt, d))}
          onCreateAndEdit={async (d) => {
            if (teamAt !== 'new') {
              await store.patchTeam(teamAt, d)
              await store.openWorkflow('team', teamAt)
              return
            }
            await store.createTeam(d)
            // 방금 만든 팀: 같은 이름 중 가장 늦게 만든 팀.
            const made = store
              .get()
              .teams.filter((x) => x.name === d.name)
              .sort((a, b) => b.createdAt - a.createdAt)[0]
            if (made) await store.openWorkflow('team', made.id)
          }}
          onDelete={() => store.deleteTeam(teamAt)}
          onClose={() => setTeamAt(undefined)}
        />
      )}
      {flow && (
        <WorkflowEditor
          key={flow.id}
          workflow={flow}
          spaces={spaces}
          request={editRequest?.id === flow.id ? editRequest.text : ''}
          propose={store.client.channels.draft}
          processes={workflows}
          onSelectProcess={store.selectProcess}
          onCreateProcess={(input) => store.addProcess(flow.scope, flow.ownerId, input)}
          onRemoveProcess={() => store.removeProcess(flow.id)}
          runs={runs}
          teams={teams}
          members={members}
          onSave={(input) => store.saveWorkflow(flow.id, input)}
          onOn={(on) => store.setWorkflowOn(flow.id, on)}
          onRun={() => store.runWorkflow(flow.id)}
          onDecide={store.decideRun}
          onCancelRun={store.cancelRun}
          onOwner={(scope, id) => void store.openWorkflow(scope, id).catch(() => {})}
          onClose={() => {
            setEditRequest(undefined)
            store.closeWorkflow()
          }}
        />
      )}
      <RecentTabs
        tabs={tabs}
        active={activeTabId}
        members={members}
        mode={usage.settings.ctrlTabOrderMode}
        activate={(id) => {
          setOverview(false)
          activateTab(id)
        }}
      />
      {settingsAt && (
        <SettingsDialog
          floating={floating.settings}
          store={store}
          section={settingsAt}
          pluginReview={pluginReview}
          onSection={changeSection}
          onClose={() => changeSection()}
          local={who?.kind !== 'device'}
          version={version}
          hosts={hosts}
          lang={lang}
          onLang={(l) => onLang?.(l)}
          client={store.client}
          onPairing={() => {
            changeSection()
            setRemoteOpen(true)
          }}
          onConnectRemote={() => {
            changeSection()
            setAdding(true)
          }}
        />
      )}
      {adding && (
        <AddHostDialog
          hasLocal={hasLocal}
          onClose={() => setAdding(false)}
          onAdd={(name, code) => store.addHost(name, code)}
          onConnectLocal={() => store.addLocalHost(localName)}
        />
      )}
      {newIn && (
        <NewWorktreeDialog
          remote={who?.kind === 'device'}
          store={store}
          at={newIn}
          onClose={() => setNewIn(undefined)}
          onCreated={opening((ref: WorktreeRef) => {
            setNewIn(undefined)
            store.selectWorktree(ref)
            // 어떤 에이전트로 시작할지는 사용자가 고른다.
            setMenuOpen(true)
          })}
        />
      )}
      {moving && (
        <QuickMove
          onClose={closeMove}
          items={[
            ...chats.map((s): MoveItem => ({
              id: `chat:${s.hostId}/${s.sessionId}`,
              group: 'chats',
              title: s.title,
              detail: [t(`agent.status.${s.status}`), spaceLabel(s)].filter(Boolean).join(' · '),
              // Bot의 채팅은 탭 이름이 Bot 이름이다.
              keywords: `${s.agent} ${members.find((m) => m.session?.hostId === s.hostId && m.session.sessionId === s.sessionId)?.name ?? ''}`,
              run: opening(() => {
                setOverview(false)
                selectTarget(s)
                store.attachAgent(s.hostId, s.sessionId)
              }),
            })),
            ...tabs
              // 에이전트 탭은 위의 채팅과 같은 곳이다.
              .filter((x) => x.kind !== 'agent' || !chats.some((s) => s.sessionId === x.sessionId))
              .map((x): MoveItem => ({
                id: `tab:${x.id}`,
                group: 'tabs',
                title: tabTitle(x),
                detail: '',
                run: opening(() => {
                  setOverview(false)
                  selectTarget(tabTarget(store.get(), x.id))
                  store.activate(x.id)
                }),
              })),
            ...spaces
              .filter((s) => hosts.some((h) => h.id === s.hostId && h.state === 'connected'))
              .map((s): MoveItem => ({
                id: `space:${s.hostId}/${s.worktreeId}`,
                group: 'spaces',
                title: s.label.split(' · ').slice(2).join(' · '),
                detail: s.label.split(' · ').slice(0, 2).join(' · '),
                run: () => (channels ? chooseChannel(s) : store.selectWorktree(s)),
              })),
            ...tickets.map((k): MoveItem => ({
              id: `ticket:${k.id}`,
              group: 'tickets',
              title: k.title,
              detail: `${ticketKey(k)} · ${t(`ticket.status.${k.status}`)}`,
              run: () => setTicketAt({ id: k.id }),
            })),
            ...(
              [
                ['menu.terminal', '⌃`', newTerminal],
                ...(window.pitter?.browser ? ([['menu.browser', '⌘⇧B', newBrowser]] as const) : []),
                ['find.name', '⌘P', () => setFinding('name')],
                ['find.text', '⌘⇧F', () => setFinding('text')],
                ['ticket.new', '', () => setTicketAt({})],
                ['ticket.board', '', () => setBoard(true)],
                ['cal.title', '', () => setCalendar(true)],
                ...(who?.kind !== 'device'
                  ? ([['menu.logs', '', () => store.openLog({ kind: 'app' }, t('logs.app'))]] as const)
                  : []),
                ...(scenesReady
                  ? ([['menu.scenes', '', () => store.openScene(undefined, t('scene.list'))]] as const)
                  : []),
                ['header.settings', '⌘,', () => openSettings()],
              ] as const
            )
              // 파일 찾기는 연결된 워크트리가 있어야 한다.
              .filter(([key]) => !key.startsWith('find.') || (selected && !offline))
              .map(([key, keys, run]): MoveItem => ({
                id: key,
                group: 'actions',
                title: t(key),
                detail: keyHint(keys),
                run,
              })),
          ]}
        />
      )}
      {finding && selected && (
        <FindDialog
          client={store.client}
          worktree={selected}
          mode={finding}
          onMode={setFinding}
          onOpen={opening((path: string, line?: number) => {
            closeFind()
            store.openFile(selected, path, undefined, line)
          })}
          onClose={closeFind}
        />
      )}
      {fileTask && !offline && workspaceKey(fileTask.at) === workspaceKey(selected) && (
        <FileDialog
          store={store}
          worktree={fileTask.at}
          task={fileTask.task}
          stillSelected={() =>
            workspaceKey(store.get().selectedWorktree) === workspaceKey(fileTask.at) &&
            !store.get().disconnected &&
            store.get().hosts.some((h) => h.id === fileTask.at.hostId && h.state === 'connected')
          }
          onChanged={(path) => {
            if (workspaceKey(store.get().selectedWorktree) !== workspaceKey(fileTask.at)) return
            if (path) {
              revealFile(fileTask.at, path)
              closeDrawer()
            }
            setFilesRev((n) => n + 1)
            git.refresh()
          }}
          onClose={closeFileTask}
        />
      )}
      <ExtensionPrompts api={window.pitter?.extensions} />
      {removing && <RemoveWorktreeDialog store={store} at={removing} onClose={() => setRemoving(undefined)} />}
      {pickingDevice && simulatorEnabled && (
        <DevicePicker manual={pickingDevice === 'manual'} store={store} onClose={() => setPickingDevice(undefined)} />
      )}
      {remoteOpen && (
        <RemoteDialog client={store.client} local={who?.kind !== 'device'} onClose={() => setRemoteOpen(false)} />
      )}
      {ctx && (
        <ContextMenu
          x={ctx.x}
          y={ctx.y}
          items={ctx.items}
          keyboard={ctx.keyboard}
          color={
            ctx.tab
              ? {
                  value: tabs.find((x) => x.id === ctx.tab)?.color,
                  pick: (color) => store.colorTab(ctx.tab!, color),
                }
              : undefined
          }
          onPicked={() => setCtx(null)}
          onDismiss={() => setCtx(null)}
        />
      )}
      <Notices notices={notices} onDismiss={store.dismissNotice} />
    </div>
  )
}

/** 맥이 아니면 단축키를 Ctrl·Shift로 적는다. */
const keyHint = (keys: string) =>
  navigator.platform.startsWith('Mac') ? keys : keys.replace(/[⌘⌃]/, 'Ctrl+').replace('⇧', 'Shift+')

const headButton = {
  width: 28,
  height: 28,
  borderRadius: 6,
  color: 'var(--muted)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
} as const

/** 새 터미널 탭 이름: 저장소 이름(시안 `zsh · st`의 st 자리). */
export function worktreeTitle(store: PitterStore, ref: { hostId: string; worktreeId: string }): string {
  for (const repo of store.get().trees[ref.hostId] ?? [])
    if (repo.worktrees.some((w) => w.id === ref.worktreeId)) return `zsh · ${repo.name}`
  return 'zsh'
}
