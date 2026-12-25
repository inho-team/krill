import { TerminalDictation } from './TerminalDictation.js'
import type { PaneControl } from './SplitView.js'
import { usePaneKeys } from '../settings/bindings.js'
import { TerminalSearch } from './TerminalSearch.js'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { useWebLink } from '../browser/LinkProvider.js'
import { attachTerminalMouseWheelMultiplier } from './orca/pane-terminal-mouse-wheel.js'
import { resolveTerminalJisYenInput } from './orca/terminal-jis-yen-input.js'
import { stripTerminalSelectionGutter } from './orca/terminal-selection-gutter.js'
import { QuickLauncher } from './QuickLauncher.js'
import type { PitterSettings } from '@pitter/protocol'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { createRendering } from './rendering.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { usePitter, type PitterStore, type Pane } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { ShortcutKeys, useKeyLatch } from '../mobile/ShortcutKeys.js'
import { createInputBatcher } from './input.js'
import { isIOS } from '../pwa/standalone.js'
import { composeJamo } from './jamo-input.js'
import { DaemonBanner, GapBanner } from './GapBanner.js'
import { muteReplies } from './mute-replies.js'
import { PhoneFitBanner } from './PhoneFitBanner.js'
import { terminalFontOf } from '../settings/appearance.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { terminalPalette, renderTheme } from './xterm-theme.js'

function terminalOptions(s: PitterSettings) {
  return {
    lineHeight: s.terminalLineHeight,
    fontWeight: s.terminalFontWeight,
    fontWeightBold: s.terminalFontWeightBold,
    drawBoldTextInBrightColors: s.terminalBoldBrightColors,
    minimumContrastRatio: s.terminalMinimumContrastRatio,
    scrollSensitivity: s.terminalScrollSensitivity,
    fastScrollSensitivity: s.terminalFastScrollSensitivity,
    scrollOnUserInput: s.terminalScrollOnUserInput,
    macOptionIsMeta: s.terminalMacOptionAsAlt,
    cursorStyle: s.cursorStyle,
    wordSeparator: s.terminalWordSeparator,
    scrollback: s.scrollback,
  }
}
type Props = {
  store: PitterStore
  pane: Pane
  control?: PaneControl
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

/** 터미널 한 칸(4.1절: mono 12.5px, 줄 높이 1.7, padding 16px 20px). */
export function TerminalPane({ store, pane, control, focus, mobile, phone, note, keys = mobile }: Props) {
  const [search, setSearch] = useState<Terminal>()
  const paneControl = useRef(control)
  useEffect(() => {
    paneControl.current = control
  }, [control])
  const follow = useWebLink()
  const linkRef = useRef(follow)
  useEffect(() => {
    linkRef.current = follow
  }, [follow])
  const ref = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const { t } = useI18n()
  const offline = usePitter(
    store,
    (s) =>
      s.disconnected ||
      s.hosts.some((h) => h.id === pane.hostId && h.state !== 'connected' && h.daemon?.state !== 'connected'),
  )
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
  const { hostId, terminalId } = pane
  const { settings, light, localFonts } = usePitterSettings()
  const registerShortcut = usePaneKeys(settings.terminalShortcutPolicy)
  // 모바일에서 공유 기본값을 사용할 때만 기존 12px을 유지한다.
  const font =
    mobile && !localFonts && settings.terminalSize === 13
      ? { fontFamily: terminalFontOf(settings).fontFamily, fontSize: 12 }
      : terminalFontOf(settings)
  const palette = useMemo(
    () => terminalPalette(settings, light && settings.terminalUseSeparateLightTheme),
    [settings, light],
  )
  const rendering = useRef<ReturnType<typeof createRendering>>(null)
  const optionsRef = useRef({ font, settings, palette })
  useEffect(() => {
    optionsRef.current = { font, settings, palette }
  })

  useEffect(() => {
    const el = ref.current
    if (!el) return
    function activate(e: MouseEvent, url: string) {
      if (!term.hasSelection()) linkRef.current?.(e, url, 'terminal')
    }
    const term = new Terminal({
      fontFamily: optionsRef.current.font.fontFamily,
      fontSize: optionsRef.current.font.fontSize,
      ...terminalOptions(optionsRef.current.settings),
      cursorBlink: false,
      linkHandler: { activate },
      allowProposedApi: true,
      allowTransparency: true,
      theme: renderTheme(el, optionsRef.current.palette),
    })
    termRef.current = term
    let answered = false
    muteReplies(term, () => answered)
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new WebLinksAddon(activate))
    term.open(el)
    if (term.element)
      rendering.current = createRendering(term, el, () => answered, optionsRef.current.settings.terminalInlineImages)
    /** 칸에 맞는 크기를 잰다. 폰 크기로 쓰는 Pitter 터미널은 그 크기로 두고, 되돌릴 크기만 알린다. */
    const measure = () => {
      if (el.clientWidth <= 0 || el.clientHeight <= 0) return { cols: term.cols, rows: term.rows }
      if (!phone && answered && store.fitOf(hostId, terminalId)) return fit.proposeDimensions() ?? term
      fit.fit()
      return { cols: term.cols, rows: term.rows }
    }
    measure()
    attachTerminalMouseWheelMultiplier(term, {
      getTuiMouseWheelMultiplier: () => optionsRef.current.settings.terminalTuiScrollSensitivity,
    })
    const session = store.connectPane(
      { hostId, terminalId },
      { cols: Math.max(2, term.cols), rows: Math.max(1, term.rows) },
      {
        // reset()은 바로 실행되고 write()는 큐를 거치므로, 지우기도 큐에 넣어(ESC c) 순서를 지킨다.
        reset: () => term.write('\x1bc'),
        write: (d) => term.write(d),
        snapshot: (s) => {
          answered = s.answered
          // Pitter 터미널은 실제 크기로 그려야 글자가 겹치지 않는다(폰이 폰 크기로 쓰는 동안 등).
          if (answered && (s.cols !== term.cols || s.rows !== term.rows)) term.resize(s.cols, s.rows)
        },
        ended: (reason) => term.write(`\r\n\x1b[2m${endedLabel.current('term.ended', { reason })}\x1b[0m\r\n`),
      },
      phone ? { phone: true } : {},
    )
    const batcher = createInputBatcher(session.input)
    // 폰 단축키 줄의 ctrl·alt가 걸려 있으면 다음 글자에 붙인다.
    const onData = term.onData((d) => batcher.push(applyLatch(d)))
    const jamo = isIOS(navigator.userAgent, navigator.maxTouchPoints) ? composeJamo(term) : undefined
    if (!jamo && navigator.platform.startsWith('Mac')) {
      term.attachCustomKeyEventHandler((e) => {
        if (e.isComposing) return true
        const action = resolveTerminalJisYenInput(e, {
          isMac: true,
          enabled: optionsRef.current.settings.terminalJISYenToBackslash,
        })
        if (!action) return true
        e.preventDefault()
        if (action.type === 'input') term.input(action.data)
        return false
      })
    }
    finishRef.current = () => jamo?.finish()
    sendRef.current = (d) => {
      batcher.push(d)
      term.focus()
    }
    // 포커스 칸은 커서 깜빡임으로 구분한다(칸 머리가 없음, 7.2절 Q5).
    const ta = term.textarea
    const onFocus = () => {
      term.options.cursorBlink = optionsRef.current.settings.cursorBlink
      el.style.opacity = String(optionsRef.current.settings.terminalActivePaneOpacity / 100)
    }
    const onBlur = () => {
      term.options.cursorBlink = false
      el.style.opacity = String(optionsRef.current.settings.terminalInactivePaneOpacity / 100)
      delete el.dataset.hidePointer
    }
    const hide = term.onKey(() => {
      if (optionsRef.current.settings.terminalMouseHideWhileTyping) el.dataset.hidePointer = ''
    })
    const clipboardError = () => store.notify(new Error(endedLabel.current('settings.clipboardError')))
    const selectedText = () => {
      const raw = term.getSelection()
      return optionsRef.current.settings.terminalCopyTrimsGutter ? stripTerminalSelectionGutter(raw) : raw
    }
    const copyEvent = (e: ClipboardEvent) => {
      if (!e.clipboardData || !term.hasSelection() || !optionsRef.current.settings.terminalCopyTrimsGutter) return
      e.clipboardData.setData('text/plain', selectedText())
      e.preventDefault()
      e.stopPropagation()
    }
    const copySelection = async () => {
      try {
        await navigator.clipboard.writeText(selectedText())
      } catch {
        clipboardError()
      }
    }
    const copy = () => {
      if (optionsRef.current.settings.terminalClipboardOnSelect && term.hasSelection()) void copySelection()
    }
    const paste = (e: MouseEvent) => {
      if (e.ctrlKey || !optionsRef.current.settings.terminalRightClickToPaste) return
      e.preventDefault()
      e.stopPropagation()
      term.focus()
      void pasteText()
    }
    const pasteText = async () => {
      try {
        const text = await navigator.clipboard.readText()
        if (termRef.current === term && document.activeElement === term.textarea) term.paste(text)
      } catch {
        clipboardError()
      }
    }
    const unregisterKeys =
      ta &&
      registerShortcut(el, {
        scope: 'terminal',
        run(key) {
          switch (key) {
            case 'terminalCopy':
              if (!term.hasSelection()) return false
              void copySelection()
              break
            case 'terminalPaste':
              void pasteText()
              break
            case 'terminalSelect':
              term.selectAll()
              break
            case 'terminalClear':
              term.clear()
              break
            case 'terminalFind':
              setSearch(term)
              el.closest('.terminal-surface')?.querySelector<HTMLInputElement>('[data-terminal-search]')?.select()
              break
            case 'terminalExpand':
              paneControl.current?.toggle()
              break
            case 'terminalNextPane':
              paneControl.current?.move(1)
              break
            case 'terminalPrevPane':
              paneControl.current?.move(-1)
              break
          }
          return true
        },
      })
    el.addEventListener('contextmenu', paste, true)
    el.addEventListener('copy', copyEvent, true)
    el.addEventListener('mouseup', copy)
    ta?.addEventListener('focus', onFocus)
    ta?.addEventListener('blur', onBlur)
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
      batcher.flush()
      onData.dispose()
      hide.dispose()
      el.removeEventListener('copy', copyEvent, true)
      el.removeEventListener('mouseup', copy)
      el.removeEventListener('contextmenu', paste, true)
      ta?.removeEventListener('focus', onFocus)
      ta?.removeEventListener('blur', onBlur)
      session.dispose()
      rendering.current?.dispose()
      rendering.current = null
      unregisterKeys?.()
      setSearch(undefined)
      term.dispose()
      termRef.current = null
    }
  }, [store, hostId, terminalId, mobile, phone, applyLatch, registerShortcut])

  useEffect(() => {
    if (focus) termRef.current?.focus()
  }, [focus])

  // 실제 밝기(System이면 OS 변경 포함)·강조색·글꼴이 바뀌면 열린 터미널에도 건다. 바깥(설정 제공자)이 html 색을 바꾼 뒤에 읽도록 한 틀 늦춘다.
  const { accent } = settings
  useEffect(() => {
    const term = termRef.current
    const el = ref.current
    if (!term || !el) return
    const focused = document.activeElement === term.textarea
    const resize =
      term.options.lineHeight !== settings.terminalLineHeight || term.options.fontWeight !== settings.terminalFontWeight
    term.options = { ...terminalOptions(settings), cursorBlink: settings.cursorBlink && focused }
    el.style.opacity = String(
      (focused ? settings.terminalActivePaneOpacity : settings.terminalInactivePaneOpacity) / 100,
    )
    if (!settings.terminalMouseHideWhileTyping) delete el.dataset.hidePointer
    if (resize) el.dispatchEvent(new Event('krill-refit'))
  }, [settings, hostId, terminalId, mobile, phone])
  const { terminalLigatures, terminalGpuAcceleration, terminalInlineImages } = settings
  useEffect(() => {
    rendering.current?.update(
      terminalLigatures,
      font.fontFamily,
      terminalGpuAcceleration,
      pane.title,
      terminalInlineImages,
    )
  }, [
    store,
    hostId,
    terminalId,
    mobile,
    phone,
    applyLatch,
    terminalLigatures,
    terminalGpuAcceleration,
    terminalInlineImages,
    font.fontFamily,
    pane.title,
  ])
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
  }, [light, accent, fontFamily, fontSize, palette])

  const paneTools = () => (
    <>
      {search && (
        <TerminalSearch
          terminal={search}
          close={() => {
            setSearch(undefined)
            search.focus()
          }}
        />
      )}
      {!offline && !phone && !mobile && !terminalId.startsWith('krill:') && (
        <QuickLauncher
          key={hostId + ':' + terminalId}
          store={store}
          pane={pane}
          send={(text) => {
            finishRef.current()
            sendRef.current(text)
          }}
        />
      )}
      {!offline && !phone && !mobile && !terminalId.startsWith('krill:') && (
        <TerminalDictation
          key={JSON.stringify([hostId, terminalId])}
          store={store}
          pane={pane}
          insert={(text) => {
            finishRef.current()
            termRef.current?.paste(text)
            termRef.current?.focus()
          }}
        />
      )}
    </>
  )
  return (
    <div
      className="terminal-surface"
      style={{ position: 'relative', flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}
    >
      {paneTools()}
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
          padding: mobile ? 14 : `${settings.terminalPaddingY}px ${settings.terminalPaddingX}px`,
          background:
            palette.backgroundOpacity === 100
              ? (palette.colors.background ?? 'var(--bg)')
              : 'color-mix(in srgb, ' +
                (palette.colors.background ?? 'var(--bg)') +
                ' ' +
                palette.backgroundOpacity +
                '%, transparent)',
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
          style={{
            transition: `opacity ${settings.terminalPaneOpacityTransitionMs}ms`,
            flex: 1,
            minWidth: 0,
            minHeight: 0,
          }}
        />
      </div>
      {keys && (
        // 조합하던 한글을 먼저 보낸 뒤 단축키를 처리한다.
        <div style={{ flex: 'none' }} onClickCapture={() => finishRef.current()}>
          <ShortcutKeys latch={latch} onSend={(d) => sendRef.current(d)} />
        </div>
      )}
    </div>
  )
}
