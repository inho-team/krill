import { TerminalImages, useSentImages } from './TerminalImages.js'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { measureWideEmoji } from '@pitter/protocol'
import { HandoffDialog } from './HandoffDialog.js'
import { ForkDialog } from './ForkDialog.js'
import type { Fork } from './session-fork.js'
import { QuickDialog } from './QuickDialog.js'
import { PaneHeader } from './PaneHeader.js'
import { TerminalMenu } from './TerminalMenu.js'
import { TerminalChat, useTerminalChat } from './TerminalChat.js'
import { browserUrl } from './terminal-links.js'
import { LinkMenu } from '../agent/LinkMenu.js'
import { registerTerminalLinks, type TerminalLinkAction } from './terminal-link-actions.js'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { TerminalSearch, type SearchState, type SearchHandle } from './TerminalSearch.js'
import { useEffect, useRef, useState, type MouseEventHandler } from 'react'
import { usePitter, type PitterStore, type TerminalTab, type Pane } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { ShortcutKeys, useKeyLatch } from '../mobile/ShortcutKeys.js'
import { installTerminalKeys } from './terminal-keys.js'
import { createInputBatcher } from './input.js'
import { isIOS } from '../pwa/standalone.js'
import { composeJamo, composeMacJamo } from './jamo-input.js'
import { ExitCard } from './ExitCard.js'
import { attachTools, type TerminalTools } from './terminal-tools.js'
import { DaemonBanner, GapBanner } from './GapBanner.js'
import { muteReplies } from './mute-replies.js'
import { PhoneFitBanner } from './PhoneFitBanner.js'
import { terminalFontOf } from '../settings/appearance.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { xtermTheme } from './xterm-theme.js'

type Props = {
  store: PitterStore
  tab?: TerminalTab
  pane: Pane
  active?: boolean
  focus?: boolean
  /** 모바일 화면(5.2절: mono 12, padding 14, 위 안내 줄, 아래 단축키 줄). */
  mobile?: boolean
  /** 등록한 폰이 붙는다: 서버가 터미널을 이 화면 크기로 맞춘다. */
  phone?: boolean
  /** 모바일 터미널 위 안내 줄(폰 크기·복원 시간). */
  note?: string
  /** 아래 단축키 줄(esc·ctrl·방향키). 기본은 모바일 화면에서만 둔다. */
  keys?: boolean
}

/** 터미널 한 칸은 세션을 유지한 채 테마와 글꼴을 바꾼다. */
export function TerminalPane({ store, pane, tab, active = true, focus, mobile, phone, note, keys = mobile }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const { t } = useI18n()
  const offline = usePitter(
    store,
    (s) =>
      s.disconnected ||
      s.hosts.some((h) => h.id === pane.hostId && h.state !== 'connected' && h.daemon?.state !== 'connected'),
  )
  const chat = useTerminalChat(store, pane, active, offline)
  const [menu, setMenu] = useState<{
    x: number
    y: number
    selection: string
    term: Terminal
    target: typeof chat.target
    link?: string | undefined
  }>()
  /** 마우스 아래의 웹 주소. 우클릭 메뉴가 쓴다. */
  const hovered = useRef<string | undefined>(undefined)
  const [handoff, setHandoff] = useState<typeof chat.target>(null)
  if (handoff && (!active || chat.open || !tab || offline || handoff !== chat.target)) setHandoff(null)
  const [fork, setFork] = useState<Fork>()
  if (fork && (!active || chat.open || !tab)) setFork(undefined)
  const [adding, setAdding] = useState<string>()
  if (adding && (!active || chat.open || !tab)) setAdding(undefined)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const desktop = !!tab && !mobile && !phone
  const [link, setLink] = useState<TerminalLinkAction>()
  if (link && (!desktop || !active || offline || chat.open || menu || editing || !link.anchor.isConnected))
    setLink(undefined)
  const canEdit = desktop && !offline && !saving && !pane.terminalId.startsWith('krill:')
  if (editing && (!active || !canEdit)) setEditing(false)
  const edit = () => {
    if (!canEdit || !tab) return
    store.showPane(tab.id, pane)
    setSearchOpen(false)
    setEditing(true)
  }
  const finish = (title?: string, restore = false) => {
    setEditing(false)
    if (restore) {
      if (chat.open)
        ref.current
          ?.closest('[data-terminal-pane]')
          ?.querySelector<HTMLTextAreaElement>('.terminal-compose textarea')
          ?.focus()
      else termRef.current?.focus()
    }
    if (!canEdit || title === undefined || title === (pane.paneTitle ?? '')) return
    setSaving(true)
    void store
      .setPaneTitle(pane, title)
      .catch(() => store.notify(t('term.titleFailed')))
      .finally(() => setSaving(false))
  }
  const tools = useRef<TerminalTools | null>(null)
  const [images, addImage] = useSentImages()
  const pendingPaste = useRef<AbortController | null>(null)
  useEffect(() => {
    const cancel = () => pendingPaste.current?.abort()
    return cancel
  }, [active, focus, chat.open, offline, pane.terminalId, pane.hostId, chat.target])
  if (menu && (!active || chat.open || menu.target !== chat.target || !tab)) setMenu(undefined)
  const paste = async () => {
    const term = termRef.current
    if (!offline && (await tools.current?.pasteImage())) return
    pendingPaste.current?.abort()
    const request = new AbortController()
    pendingPaste.current = request
    if (!term || offline) return
    try {
      const text = await navigator.clipboard.readText()
      // 권한 대화상자를 기다리는 동안 다른 칸으로 옮겨 갔다면 입력을 버린다.
      if (text && !request.signal.aborted && term === termRef.current && document.activeElement === term.textarea)
        term.paste(text)
    } catch {
      store.notify(new Error(t('term.pasteFailed')))
    }
  }
  const [searchOpen, setSearchOpen] = useState(false)
  const [search, setSearch] = useState<SearchState>({ query: '', regex: false, caseSensitive: false })
  const searchHandle = useRef<SearchHandle>(null)
  const endedLabel = useRef(t)
  useEffect(() => {
    endedLabel.current = t
  }, [t])
  const latch = useKeyLatch()
  // apply는 안정된 함수라(useCallback) 터미널을 다시 만들지 않는다.
  const applyLatch = latch.apply
  const sendRef = useRef<(d: string) => void>(() => {})
  const finishRef = useRef<() => void>(() => {})
  // 제목이 바뀌어도 터미널을 다시 만들지 않도록 id만 쓴다.
  const { hostId, terminalId, worktreeId } = pane
  const { settings, light } = usePitterSettings()
  // 모바일은 시안대로 12px 고정, 데스크톱은 설정 글꼴·크기.
  const base = mobile ? { fontFamily: terminalFontOf(settings).fontFamily, fontSize: 12 } : terminalFontOf(settings)
  // ⌘+·⌘-로 이 칸만 키운 만큼. 설정의 글꼴 크기는 그대로 둔다.
  const [bigger, setBigger] = useState(0)
  const font = { ...base, fontSize: Math.min(32, Math.max(8, base.fontSize + bigger)) }
  const [ended, setEnded] = useState(false)
  const clickBehavior = useRef(settings.terminalLinkClickBehavior)
  const lightRef = useRef(light)
  const fontRef = useRef(font)
  useEffect(() => {
    clickBehavior.current = settings.terminalLinkClickBehavior
    lightRef.current = light
    fontRef.current = font
  })

  useEffect(() => {
    const el = ref.current
    if (!el) return
    hovered.current = undefined
    const inApp = window.pitter?.browser ? (url: string) => void store.openBrowser(url).catch(store.notify) : undefined
    const term = new Terminal({
      fontFamily: fontRef.current.fontFamily,
      fontSize: fontRef.current.fontSize,
      fontWeight: mobile || navigator.platform.startsWith('Win') ? 400 : 500,
      fontWeightBold: 700,
      lineHeight: mobile ? 1.7 : 1,
      cursorBlink: true,
      cursorStyle: 'block',
      cursorInactiveStyle: 'outline',
      showCursorImmediately: true,
      scrollSensitivity: mobile ? 1 : 1.15,
      fastScrollSensitivity: 5,
      minimumContrastRatio: lightRef.current ? 4.5 : 3,
      allowProposedApi: true,
      macOptionClickForcesSelection: true,
      // 데몬 터미널의 질의에는 데몬이 답하는데 아직 이 방식을 모른다.
      vtExtensions: { colorSchemeQuery: false, kittyKeyboard: !mobile && !terminalId.startsWith('krill:') },
      ...(!mobile ? { scrollbar: { width: 7 } } : {}),
      scrollback: 5000,
      theme: xtermTheme(lightRef.current),
    })
    termRef.current = term
    let answered = false
    muteReplies(term, () => answered)
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new Unicode11Addon())
    measureWideEmoji(term)
    let cwd: string | undefined
    let snapshotCwd: string | undefined
    term.parser.registerOscHandler(7, (data) => {
      cwd = data
      return false
    })
    term.open(el)
    const clearLinks = registerTerminalLinks(term, {
      store,
      hostId,
      terminalId,
      worktreeId,
      cwd: () => cwd,
      behavior: () => (mobile || phone ? 'none' : clickBehavior.current),
      show: setLink,
      hover: (uri) => void (hovered.current = uri && browserUrl(uri)),
      inApp,
      unavailable: () => store.notify(endedLabel.current('agent.fileUnavailable')),
    })
    /** 칸에 맞는 크기를 잰다. 폰 크기로 쓰는 krill 터미널은 그 크기로 두고, 되돌릴 크기만 알린다. */
    const measure = () => {
      if (el.clientWidth <= 0 || el.clientHeight <= 0) return { cols: term.cols, rows: term.rows }
      if (!phone && answered && store.fitOf(hostId, terminalId)) return fit.proposeDimensions() ?? term
      fit.fit()
      return { cols: term.cols, rows: term.rows }
    }
    measure()
    // 다시 그리는 지난 출력에 든 요청이 지금 클립보드를 바꾸지 않게 한다.
    let replaying = false
    const session = store.connectPane(
      { hostId, terminalId },
      { cols: Math.max(2, term.cols), rows: Math.max(1, term.rows) },
      {
        // reset()은 바로 실행되고 write()는 큐를 거치므로, 지우기도 큐에 넣어(ESC c) 순서를 지킨다.
        reset: () => {
          const saved = snapshotCwd
          term.write('\x1bc', () => {
            cwd = saved
          })
        },
        write: (d) => term.write(d, replaying ? () => (replaying = false) : undefined),
        snapshot: (s) => {
          replaying = true
          setEnded(false)
          snapshotCwd = s.cwd
          answered = s.answered
          // krill 터미널은 실제 크기로 그려야 글자가 겹치지 않는다(폰이 폰 크기로 쓰는 동안 등).
          if (answered && (s.cols !== term.cols || s.rows !== term.rows)) term.resize(s.cols, s.rows)
        },
        ended: (reason) => {
          if (reason === 'end') return setEnded(true)
          term.write(`\r\n\x1b[2m${endedLabel.current('term.ended', { reason })}\x1b[0m\r\n`)
        },
      },
      phone ? { phone: true } : {},
    )
    const batcher = createInputBatcher(session.input)
    // 폰 단축키 줄의 ctrl·alt가 걸려 있으면 다음 글자에 붙인다.
    const onData = term.onData((d) => batcher.push(applyLatch(d)))
    const ios = isIOS(navigator.userAgent, navigator.maxTouchPoints)
    const macWebKit =
      navigator.platform.startsWith('Mac') &&
      /AppleWebKit/.test(navigator.userAgent) &&
      !/Chrome|Chromium/.test(navigator.userAgent)
    const jamo = ios ? composeJamo(term) : macWebKit ? composeMacJamo(term) : undefined
    if (!mobile && !ios) installTerminalKeys(term, () => store.get().hosts.find((h) => h.id === hostId)?.terminalHost)
    finishRef.current = () => jamo?.finish()
    sendRef.current = (d) => {
      batcher.push(d)
      term.focus()
    }
    const attached = attachTools({
      term,
      el,
      store,
      pane: { hostId, terminalId, title: '', ...(worktreeId ? { worktreeId } : {}) },
      replaying: () => replaying,
      send: (d) => batcher.push(d),
      onFont: (step) => setBigger((n) => (step ? Math.max(-24, Math.min(24, n + step)) : 0)),
      onImage: addImage,
    })
    tools.current = attached
    // 크기가 바뀌면 100ms 묶어서 한 번만 알린다.
    let timer: ReturnType<typeof setTimeout> | undefined
    const ro = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        refit()
      }, 100)
    })
    ro.observe(el)
    const refit = () => {
      const { cols, rows } = measure()
      if (cols >= 2 && rows >= 1) session.resize(cols, rows)
    }
    el.addEventListener('krill-refit', refit)
    return () => {
      el.removeEventListener('krill-refit', refit)
      clearTimeout(timer)
      ro.disconnect()
      jamo?.dispose()
      attached.dispose()
      tools.current = null
      batcher.flush()
      onData.dispose()
      session.dispose()
      clearLinks()
      term.dispose()
      termRef.current = null
    }
  }, [store, hostId, terminalId, worktreeId, mobile, phone, applyLatch, addImage])

  // 다음 프레임에 이전 칸으로 초점을 돌리면 그사이에 선택한 다른 칸의 입력을 가로챈다.
  const wasChat = useRef(false)
  useEffect(() => {
    if (
      !chat.open &&
      !document.activeElement?.closest('.terminal-menu,.pane-header[data-editing]') &&
      (focus || (mobile && active && wasChat.current))
    )
      termRef.current?.focus()
    wasChat.current = chat.open
  }, [focus, chat.open, mobile, active])

  const { fontFamily, fontSize } = font
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const term = termRef.current
      const el = ref.current
      if (!term || !el) return
      term.options.theme = xtermTheme(light)
      term.options.minimumContrastRatio = light ? 4.5 : 3
      if (term.options.fontFamily !== fontFamily || term.options.fontSize !== fontSize) {
        term.options.fontFamily = fontFamily
        term.options.fontSize = fontSize
        // 글꼴이 바뀌면 칸 수가 달라진다: ResizeObserver가 다시 재지 않으므로 직접 알린다.
        el.dispatchEvent(new Event('krill-refit'))
      }
    })
    return () => cancelAnimationFrame(id)
  }, [light, fontFamily, fontSize])

  const context: MouseEventHandler<HTMLDivElement> = (e) => {
    if (!tab || mobile || phone || !active || chat.open || !termRef.current) return
    e.preventDefault()
    e.stopPropagation()
    const term = termRef.current
    const rect = term.textarea?.getBoundingClientRect()
    const keyboard = !e.clientX && !e.clientY
    const x = keyboard && rect ? rect.left : e.clientX
    const y = keyboard && rect ? rect.bottom : e.clientY
    store.showPane(tab.id, pane)
    term.focus()
    const link = keyboard ? undefined : hovered.current
    setMenu({ x, y, term, target: chat.target, selection: term.getSelection(), link })
  }
  return (
    <div
      data-terminal-pane
      onKeyDownCapture={(e) => {
        if (
          link ||
          handoff ||
          fork ||
          adding ||
          editing ||
          menu ||
          chat.open ||
          e.altKey ||
          e.nativeEvent.isComposing ||
          e.keyCode === 229
        )
          return
        const key = e.key.toLowerCase()
        if (!mobile && !phone && e.target === termRef.current?.textarea) {
          if (tab && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
            const term = termRef.current
            const rect = term?.textarea?.getBoundingClientRect()
            if (term && rect) {
              e.preventDefault()
              e.stopPropagation()
              setMenu({ x: rect.left, y: rect.bottom, term, target: chat.target, selection: term.getSelection() })
              return
            }
          }
          const mac = navigator.platform.startsWith('Mac')
          if (
            (e.code === 'KeyA' || key === 'a') &&
            (mac ? e.metaKey && !e.ctrlKey && !e.shiftKey : e.ctrlKey && !e.metaKey && e.shiftKey)
          ) {
            e.preventDefault()
            e.stopPropagation()
            termRef.current?.selectAll()
            return
          }
          if (!mac && e.ctrlKey && !e.metaKey && e.shiftKey && e.code === 'KeyC') {
            const selected = termRef.current?.getSelection()
            if (selected && navigator.clipboard?.writeText) {
              e.preventDefault()
              e.stopPropagation()
              void navigator.clipboard.writeText(selected).catch(() => store.notify(t('notes.copyFailed')))
              return
            }
          }
        }
        if (
          (key === 'g' || e.code === 'KeyG') &&
          (navigator.platform.startsWith('Mac') ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) &&
          searchHandle.current?.move(e.shiftKey)
        ) {
          e.preventDefault()
          e.stopPropagation()
          return
        }
        if ((key !== 'f' && e.code !== 'KeyF') || !(e.metaKey || (e.ctrlKey && e.shiftKey))) return
        e.preventDefault()
        e.stopPropagation()
        const existing = e.currentTarget.querySelector<HTMLInputElement>('[data-terminal-search] input')
        if (existing) {
          existing.focus()
          existing.select()
          return
        }
        const selected = termRef.current?.getSelection().split(/\r?\n/)[0]
        if (selected) setSearch((prev) => ({ ...prev, query: selected }))
        setSearchOpen(true)
      }}
      style={{ position: 'relative', flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}
    >
      {desktop && (
        <div style={{ background: chat.open ? 'var(--bg)' : xtermTheme(light).background }}>
          <PaneHeader
            movable={!tab.zoomed}
            pane={pane}
            store={store}
            selected={!!focus}
            agent={chat.target?.agent}
            editing={editing}
            edit={edit}
            canEdit={canEdit}
            finish={finish}
            context={context}
          >
            <TerminalImages
              store={store}
              images={images}
              onSave={(file, notes) => void tools.current?.insert([file], notes)}
            />
          </PaneHeader>
        </div>
      )}
      <div
        inert={chat.open}
        style={{
          visibility: chat.open ? 'hidden' : 'visible',
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {offline && (
          <div role="status" style={{ padding: '6px 12px', color: 'var(--redtext)' }}>
            {t('term.reconnecting')}
          </div>
        )}
        {/* 이 화면이 폰 크기로 쓰는 중이면 되돌리라고 알리지 않는다. */}
        {!mobile && !phone && <PhoneFitBanner store={store} hostId={hostId} terminalId={terminalId} />}
        <DaemonBanner store={store} hostId={hostId} terminalId={terminalId} />
        <GapBanner store={store} hostId={hostId} terminalId={terminalId} />
        <div
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            padding: mobile ? 14 : 4,
            contain: 'paint',
            background: xtermTheme(light).background,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {mobile && note && (
            <div style={{ flex: 'none', marginBottom: 6, fontSize: 12, color: 'var(--muted)' }}>{note}</div>
          )}
          <div
            ref={ref}
            data-terminal={pane.terminalId}
            onContextMenuCapture={context}
            style={{ position: 'relative', flex: 1, minWidth: 0, minHeight: 0 }}
          />
        </div>
        {ended && !offline && <ExitCard store={store} pane={pane} />}
        {keys && (
          // 조합하던 한글을 먼저 보낸 뒤 단축키를 처리한다.
          <div style={{ flex: 'none' }} onClickCapture={() => finishRef.current()}>
            <ShortcutKeys latch={latch} onSend={(d) => sendRef.current(d)} />
          </div>
        )}
      </div>
      {link && (
        <LinkMenu
          action={link}
          close={() => setLink(undefined)}
          open={link.open}
          failed={() => store.notify(t('notes.copyFailed'))}
        />
      )}
      {handoff && active && (
        <HandoffDialog
          key={JSON.stringify([pane.hostId, pane.terminalId])}
          store={store}
          pane={pane}
          target={handoff}
          done={() => {
            setHandoff(null)
            termRef.current?.focus()
          }}
        />
      )}
      {fork && active && (
        <ForkDialog
          source={fork}
          store={store}
          pane={pane}
          done={() => {
            setFork(undefined)
            termRef.current?.focus()
          }}
        />
      )}
      {adding && active && (
        <QuickDialog
          store={store}
          hostId={adding}
          pane={pane}
          done={() => {
            setAdding(undefined)
            termRef.current?.focus()
          }}
        />
      )}
      {menu && tab && active && !chat.open && (
        <TerminalMenu
          handoff={() => setHandoff(chat.target)}
          fork={setFork}
          addQuick={setAdding}
          editTitle={canEdit ? edit : undefined}
          clearTitle={() => finish('', true)}
          point={menu}
          term={menu.term}
          tab={tab}
          pane={pane}
          chat={chat}
          store={store}
          dismiss={() => setMenu(undefined)}
          paste={() => void paste()}
        />
      )}
      {searchOpen && !chat.open && (
        <TerminalSearch
          termRef={termRef}
          state={search}
          ref={searchHandle}
          update={setSearch}
          close={() => {
            setSearchOpen(false)
            termRef.current?.focus()
          }}
        />
      )}
      <TerminalChat chat={chat} mobile={!!mobile} focus={!!focus} />
    </div>
  )
}
