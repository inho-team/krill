import { isOrcaTerminal } from '../api/terminal-id.js'
import { useWebLink } from '../browser/link-context.js'
import { PaneStatus, surfaceStyle } from './PaneActions.js'
import { PaneActions, selectOrCopy, type PaneKey, useSearchKeys, baseFont } from './PaneActions.js'
import { usePanePreferences, terminalOptions, attachPreferences } from './pane-preferences.js'
import { createRendering } from './rendering.js'
import { renderTheme } from './xterm-theme.js'
import { TerminalImages, useSentImages } from './TerminalImages.js'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { measureWideEmoji } from '@pitter/protocol'
import { PaneHeader } from './PaneHeader.js'
import { TerminalChat, useTerminalChat } from './TerminalChat.js'
import { browserUrl } from './terminal-links.js'
import { PaneDialogs, usePaneDialogs, useTitleEditor } from './PaneDialogs.js'
import { registerTerminalLinks } from './terminal-link-actions.js'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import './terminal-xterm.css'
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
import { muteReplies } from './mute-replies.js'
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
  /** 마우스 아래의 웹 주소. 우클릭 메뉴가 쓴다. */
  const follow = useWebLink()
  const followRef = useRef(follow)
  useEffect(() => {
    followRef.current = follow
  }, [follow])
  const hovered = useRef<string | undefined>(undefined)
  const desktop = !!tab && !mobile && !phone
  const [searchOpen, setSearchOpen] = useState(false)
  const editor = useTitleEditor(
    store,
    pane,
    tab,
    desktop && !offline,
    active,
    () => {
      if (chat.open)
        ref.current
          ?.closest('[data-terminal-pane]')
          ?.querySelector<HTMLTextAreaElement>('.terminal-compose textarea')
          ?.focus()
      else termRef.current?.focus()
    },
    () => setSearchOpen(false),
  )
  const { editing, edit, finish, canEdit } = editor
  const dialogs = usePaneDialogs({ active, tab, desktop, editing, chat, offline })
  const { menu, setMenu, handoff, fork, adding, link, setLink } = dialogs
  const tools = useRef<TerminalTools | null>(null)
  const [images, addImage] = useSentImages()
  const pendingPaste = useRef<AbortController | null>(null)
  useEffect(() => {
    const cancel = () => pendingPaste.current?.abort()
    return cancel
  }, [active, focus, chat.open, offline, pane.terminalId, pane.hostId, chat.target])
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
  const { settings, light, localFonts } = usePitterSettings()
  // 모바일은 시안대로 12px 고정, 데스크톱은 설정 글꼴·크기.
  const base = baseFont(settings, !!mobile, localFonts)
  // ⌘+·⌘-로 이 칸만 키운 만큼. 설정의 글꼴 크기는 그대로 둔다.
  const [bigger, setBigger] = useState(0)
  const font = { ...base, fontSize: Math.min(32, Math.max(8, base.fontSize + bigger)) }
  const prefs = usePanePreferences(
    ref,
    termRef,
    store,
    pane,
    tab,
    settings,
    light,
    !!mobile,
    font,
    () => {
      setSearchOpen(true)
      ref.current
        ?.closest('[data-terminal-pane]')
        ?.querySelector<HTMLInputElement>('[data-terminal-search] input')
        ?.select()
    },
    () => void paste(),
  )
  const { palette } = prefs
  const prefsRef = useRef({ prefs, pane })
  useEffect(() => {
    prefsRef.current = { prefs, pane }
  })
  const background = palette.colors.background ?? xtermTheme(light).background
  const [ended, setEnded] = useState<'end' | 'lost'>()
  const clickBehavior = useRef(settings.terminalLinkClickBehavior)
  const fontRef = useRef(font)
  useEffect(() => {
    clickBehavior.current = settings.terminalLinkClickBehavior
    fontRef.current = font
  })

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const { prefs, pane } = prefsRef.current
    const { rendering, optionsRef } = prefs
    hovered.current = undefined
    const inApp = window.pitter?.browser ? (url: string) => void store.openBrowser(url).catch(store.notify) : undefined
    const term = new Terminal({
      fontFamily: fontRef.current.fontFamily,
      fontSize: fontRef.current.fontSize,
      ...terminalOptions(optionsRef.current.settings, !!mobile, optionsRef.current.light),
      cursorBlink: optionsRef.current.settings.cursorBlink,
      cursorInactiveStyle: 'outline',
      showCursorImmediately: true,
      allowTransparency: true,
      allowProposedApi: true,
      macOptionClickForcesSelection: true,
      // 데몬·SSH 터미널의 질의에는 Pitter 쪽이 답하는데 아직 이 방식을 모른다.
      vtExtensions: { colorSchemeQuery: false, kittyKeyboard: !mobile && isOrcaTerminal(terminalId) },
      ...(!mobile ? { scrollbar: { width: 7 } } : {}),
      theme: renderTheme(el, optionsRef.current.palette),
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
    if (term.element) {
      const s = optionsRef.current.settings
      rendering.current = createRendering(term, el, () => answered, s.terminalInlineImages)
      rendering.current.update(
        s.terminalLigatures,
        fontRef.current.fontFamily,
        s.terminalGpuAcceleration,
        pane.title,
        s.terminalInlineImages,
      )
    }
    const disposePrefs = attachPreferences(term, el, store, pane, prefs, () =>
      store.notify(new Error(endedLabel.current('settings.clipboardError'))),
    )
    const clearLinks = registerTerminalLinks(term, {
      store,
      hostId,
      terminalId,
      worktreeId,
      cwd: () => cwd,
      behavior: () => (mobile || phone ? 'none' : clickBehavior.current),
      show: setLink,
      hover: (uri) => void (hovered.current = uri && browserUrl(uri)),
      follow: () => followRef.current,
      inApp,
      unavailable: () => store.notify(endedLabel.current('agent.fileUnavailable')),
    })
    /** 칸에 맞는 크기를 잰다. 폰 크기로 쓰는 Pitter 터미널은 그 크기로 두고, 되돌릴 크기만 알린다. */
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
          setEnded(undefined)
          snapshotCwd = s.cwd
          answered = s.answered
          // Pitter 터미널은 실제 크기로 그려야 글자가 겹치지 않는다(폰이 폰 크기로 쓰는 동안 등).
          if (answered && (s.cols !== term.cols || s.rows !== term.rows)) term.resize(s.cols, s.rows)
        },
        ended: (reason) => {
          if (reason === 'end') return setEnded('end')
          if (reason === 'ssh_lost') return setEnded('lost')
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
    if (!mobile && !ios)
      installTerminalKeys(
        term,
        () => store.get().hosts.find((h) => h.id === hostId)?.terminalHost,
        () => optionsRef.current.settings.terminalJISYenToBackslash,
      )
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
      noFiles: () => endedLabel.current('ssh.noFiles'),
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
      disposePrefs()
      rendering.current?.dispose()
      rendering.current = null
      clearLinks()
      term.dispose()
      termRef.current = null
    }
  }, [store, hostId, terminalId, worktreeId, mobile, phone, applyLatch, setLink, addImage])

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
      term.options.theme = renderTheme(el, palette)
      if (term.options.fontFamily !== fontFamily || term.options.fontSize !== fontSize) {
        term.options.fontFamily = fontFamily
        term.options.fontSize = fontSize
        // 글꼴이 바뀌면 칸 수가 달라진다: ResizeObserver가 다시 재지 않으므로 직접 알린다.
        el.dispatchEvent(new Event('krill-refit'))
      }
    })
    return () => cancelAnimationFrame(id)
  }, [light, palette, fontFamily, fontSize])

  const searchPanel = () =>
    searchOpen &&
    !chat.open && (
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
    )
  const keyboardMenu = (e: PaneKey) => {
    if (tab && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
      const term = termRef.current
      const rect = term?.textarea?.getBoundingClientRect()
      if (term && rect) {
        e.preventDefault()
        e.stopPropagation()
        setMenu({ x: rect.left, y: rect.bottom, term, target: chat.target, selection: term.getSelection() })
        return true
      }
    }

    return false
  }
  const searchKey = useSearchKeys(searchHandle, termRef, setSearch, setSearchOpen)
  const context: MouseEventHandler<HTMLDivElement> = (e) => {
    if (!tab || mobile || phone || !active || chat.open || !termRef.current) return
    e.preventDefault()
    e.stopPropagation()
    const term = termRef.current
    if (settings.terminalRightClickToPaste && !e.ctrlKey && (e.clientX || e.clientY)) {
      term.focus()
      void paste()
      return
    }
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
      className="terminal-surface"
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
        const term = termRef.current
        if (!mobile && !phone && term && e.target === term.textarea) {
          if (keyboardMenu(e) || selectOrCopy(e, term, () => store.notify(t('notes.copyFailed')))) return
        }
        searchKey(e)
      }}
      style={{ position: 'relative', flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}
    >
      {desktop && (
        <div style={{ background: chat.open ? 'var(--bg)' : background }}>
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
        <PaneActions
          store={store}
          pane={pane}
          disabled={offline || !!phone || !!mobile}
          termRef={termRef}
          sendRef={sendRef}
          finishRef={finishRef}
        />
        <PaneStatus store={store} pane={pane} mobile={!!mobile} phone={!!phone} offline={offline} />
        <div style={surfaceStyle(!!mobile, settings, background, palette.backgroundOpacity)}>
          {mobile && note && (
            <div style={{ flex: 'none', marginBottom: 6, fontSize: 12, color: 'var(--muted)' }}>{note}</div>
          )}
          <div
            ref={ref}
            data-terminal={pane.terminalId}
            onMouseMove={(e) => {
              delete e.currentTarget.dataset.hidePointer
            }}
            onMouseEnter={(e) => {
              if (
                !mobile &&
                settings.terminalFocusFollowsMouse &&
                !e.buttons &&
                !document.querySelector('[aria-modal="true"]')
              )
                termRef.current?.focus()
            }}
            onContextMenuCapture={context}
            style={{
              transition: `opacity ${settings.terminalPaneOpacityTransitionMs}ms`,
              position: 'relative',
              flex: 1,
              minWidth: 0,
              minHeight: 0,
            }}
          />
        </div>
        {ended && !offline && <ExitCard store={store} pane={pane} lost={ended === 'lost'} />}
        {keys && (
          // 조합하던 한글을 먼저 보낸 뒤 단축키를 처리한다.
          <div style={{ flex: 'none' }} onClickCapture={() => finishRef.current()}>
            <ShortcutKeys latch={latch} onSend={(d) => sendRef.current(d)} />
          </div>
        )}
      </div>
      <PaneDialogs
        dialogs={dialogs}
        editor={editor}
        store={store}
        pane={pane}
        tab={tab}
        termRef={termRef}
        chat={chat}
        paste={paste}
      />
      {searchPanel()}
      <TerminalChat chat={chat} mobile={!!mobile} focus={!!focus} />
    </div>
  )
}
