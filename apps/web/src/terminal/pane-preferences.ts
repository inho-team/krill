import { useMemo, useEffect, useRef } from 'react'
import type { Terminal } from '@xterm/xterm'
import { terminalPalette } from './xterm-theme.js'
import type { Pane, TerminalTab, PitterStore } from '../api/store.js'
import { usePaneKeys } from '../settings/bindings.js'
import { attachTerminalMouseWheelMultiplier } from './orca/pane-terminal-mouse-wheel.js'
import { stripTerminalSelectionGutter } from './orca/terminal-selection-gutter.js'
import type { PitterSettings } from '@pitter/protocol'
import { createRendering } from './rendering.js'
export function terminalOptions(s: PitterSettings) {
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

export function usePanePreferences(
  ref: React.RefObject<HTMLDivElement | null>,
  termRef: React.RefObject<Terminal | null>,
  store: PitterStore,
  pane: Pane,
  tab: TerminalTab | undefined,
  settings: PitterSettings,
  light: boolean,
  font: { fontFamily: string; fontSize: number },
  find: () => void,
  paste: () => void,
) {
  const { hostId, terminalId } = pane
  const registerShortcut = usePaneKeys(settings.terminalShortcutPolicy)
  const latest = useRef({ tab, find, paste })
  useEffect(() => {
    latest.current = { tab, find, paste }
  })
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
  }, [settings, hostId, terminalId, store, ref, termRef])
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
    terminalLigatures,
    terminalGpuAcceleration,
    terminalInlineImages,
    font.fontFamily,
    pane.title,
  ])
  return { ref, termRef, palette, optionsRef, rendering, registerShortcut, latest }
}
export function attachPreferences(
  term: Terminal,
  el: HTMLDivElement,
  store: PitterStore,
  pane: Pane,
  options: ReturnType<typeof usePanePreferences>,
  failed: () => void,
) {
  const { optionsRef, registerShortcut, latest } = options
  const move = (n: number) => {
    const { tab } = latest.current
    if (!tab || tab.panes.length < 2) return
    const i = tab.panes.findIndex((p) => p.hostId === pane.hostId && p.terminalId === pane.terminalId)
    store.showPane(tab.id, tab.panes[(i + n + tab.panes.length) % tab.panes.length]!)
  }
  attachTerminalMouseWheelMultiplier(term, {
    getTuiMouseWheelMultiplier: () => optionsRef.current.settings.terminalTuiScrollSensitivity,
  })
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
  const clipboardError = failed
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
            latest.current.paste()
            break
          case 'terminalSelect':
            term.selectAll()
            break
          case 'terminalClear':
            term.clear()
            break
          case 'terminalFind':
            latest.current.find()

            break
          case 'terminalExpand':
            if (latest.current.tab) store.togglePaneZoom(latest.current.tab.id)
            break
          case 'terminalNextPane':
            move(1)
            break
          case 'terminalPrevPane':
            move(-1)
            break
        }
        return true
      },
    })

  el.addEventListener('copy', copyEvent, true)
  el.addEventListener('mouseup', copy)
  ta?.addEventListener('focus', onFocus)
  ta?.addEventListener('blur', onBlur)

  return () => {
    hide.dispose()
    el.removeEventListener('copy', copyEvent, true)
    el.removeEventListener('mouseup', copy)
    ta?.removeEventListener('focus', onFocus)
    ta?.removeEventListener('blur', onBlur)
    unregisterKeys?.()
  }
}
