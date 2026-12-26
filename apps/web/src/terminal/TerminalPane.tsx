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
  /** The mobile screen (section 5.2: mono 12, padding 14, hint row on top, shortcut row at the bottom). */
  mobile?: boolean
  /** A registered phone is attaching: the server fits the terminal to this screen's size. */
  phone?: boolean
  /** The hint row above the mobile terminal (phone size, restore time). */
  note?: string
  /** The bottom shortcut row (esc, ctrl, arrows). By default only on mobile screens. */
  keys?: boolean
}

/** A terminal pane changes theme and font while keeping its session. */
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
  /** The web address under the mouse. Used by the right-click menu. */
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
      // Drops the input if focus moved to another pane while waiting for the permission dialog.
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
  // apply is a stable function (useCallback), so it does not recreate the terminal.
  const applyLatch = latch.apply
  const sendRef = useRef<(d: string) => void>(() => {})
  const finishRef = useRef<() => void>(() => {})
  // Uses only the id so a title change does not recreate the terminal.
  const { hostId, terminalId, worktreeId } = pane
  const { settings, light, localFonts } = usePitterSettings()
  // Mobile is fixed at 12px as in the mockup; desktop uses the font and size from settings.
  const base = baseFont(settings, !!mobile, localFonts)
  // How much ⌘+ and ⌘- enlarged only this pane. The font size in settings stays the same.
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
      // Pitter answers queries for daemon and SSH terminals, and does not know this method yet.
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
    /** Measures the size that fits the pane. A Pitter terminal used at phone size keeps that size, and only the size to restore is reported. */
    const measure = () => {
      if (el.clientWidth <= 0 || el.clientHeight <= 0) return { cols: term.cols, rows: term.rows }
      if (!phone && answered && store.fitOf(hostId, terminalId)) return fit.proposeDimensions() ?? term
      fit.fit()
      return { cols: term.cols, rows: term.rows }
    }
    measure()
    // Keeps requests inside replayed output from changing the clipboard now.
    let replaying = false
    const session = store.connectPane(
      { hostId, terminalId },
      { cols: Math.max(2, term.cols), rows: Math.max(1, term.rows) },
      {
        // reset() runs at once while write() goes through a queue, so the clear is queued too (ESC c) to keep the order.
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
          // A Pitter terminal must be drawn at its real size so text does not overlap (for example while a phone uses it at phone size).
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
    // If ctrl or alt is latched in the phone's shortcut row, applies it to the next character.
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
    // Size changes are grouped over 100ms and reported once.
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

  // Returning focus to the previous pane in the next frame would steal input from another pane selected meanwhile.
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
        // A font change alters the number of cells. ResizeObserver does not measure again, so it is reported directly.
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
          // Sends the Hangul being composed first, then handles the shortcut.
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
