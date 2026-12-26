import { isOrcaTerminal } from '../api/terminal-id.js'
import { useI18n } from '../i18n/index.js'
import { PhoneFitBanner } from './PhoneFitBanner.js'
import { DaemonBanner, GapBanner } from './GapBanner.js'
import type { Terminal } from '@xterm/xterm'
import type { PitterSettings } from '@pitter/protocol'
import { terminalFontOf } from '../settings/appearance.js'
import type { SearchState, SearchHandle } from './TerminalSearch.js'
import { TerminalDictation } from './TerminalDictation.js'
import { QuickLauncher } from './QuickLauncher.js'
import type { Pane, PitterStore } from '../api/store.js'
export type PaneKey = React.KeyboardEvent<HTMLDivElement>

export function selectOrCopy(e: PaneKey, term: Terminal, failed: () => void) {
  const key = e.key.toLowerCase()
  const mac = navigator.platform.startsWith('Mac')
  if (
    (e.code === 'KeyA' || key === 'a') &&
    (mac ? e.metaKey && !e.ctrlKey && !e.shiftKey : e.ctrlKey && !e.metaKey && e.shiftKey)
  ) {
    e.preventDefault()
    e.stopPropagation()
    term.selectAll()
    return true
  }
  if (!mac && e.ctrlKey && !e.metaKey && e.shiftKey && e.code === 'KeyC') {
    const selected = term.getSelection()
    if (selected && navigator.clipboard?.writeText) {
      e.preventDefault()
      e.stopPropagation()
      void navigator.clipboard.writeText(selected).catch(failed)
      return true
    }
  }

  return false
}

export function baseFont(settings: PitterSettings, mobile: boolean, localFonts: boolean) {
  const base =
    mobile && !localFonts && settings.terminalSize === 14
      ? { fontFamily: terminalFontOf(settings).fontFamily, fontSize: 12 }
      : terminalFontOf(settings)
  return base
}
export function useSearchKeys(
  searchHandle: React.RefObject<SearchHandle | null>,
  termRef: React.RefObject<Terminal | null>,
  setSearch: React.Dispatch<React.SetStateAction<SearchState>>,
  setSearchOpen: (value: boolean) => void,
) {
  const searchKey = (e: PaneKey) => {
    const key = e.key.toLowerCase()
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
  }
  return searchKey
}
export function PaneActions({
  store,
  pane,
  disabled,
  termRef,
  sendRef,
  finishRef,
}: {
  store: PitterStore
  pane: Pane
  disabled: boolean
  termRef: React.RefObject<Terminal | null>
  sendRef: React.RefObject<(d: string) => void>
  finishRef: React.RefObject<() => void>
}) {
  const { terminalId, hostId } = pane
  return (
    <>
      {' '}
      {!disabled && isOrcaTerminal(terminalId) && (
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
      {!disabled && isOrcaTerminal(terminalId) && (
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
}

export function PaneStatus({
  store,
  pane,
  mobile,
  phone,
  offline,
}: {
  store: PitterStore
  pane: Pane
  mobile: boolean
  phone: boolean
  offline: boolean
}) {
  const { t } = useI18n()
  const { hostId, terminalId } = pane
  return (
    <>
      {' '}
      {offline && (
        <div role="status" style={{ padding: '6px 12px', color: 'var(--redtext)' }}>
          {t('term.reconnecting')}
        </div>
      )}
      {/* Does not suggest restoring while this screen is the one using it at phone size. */}
      {!mobile && !phone && <PhoneFitBanner store={store} hostId={hostId} terminalId={terminalId} />}
      <DaemonBanner store={store} hostId={hostId} terminalId={terminalId} />
      <GapBanner store={store} hostId={hostId} terminalId={terminalId} />
    </>
  )
}

export function surfaceStyle(
  mobile: boolean,
  settings: import('@pitter/protocol').PitterSettings,
  background: string | undefined,
  opacity: number,
): React.CSSProperties {
  return {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    padding: mobile ? 14 : `${settings.terminalPaddingY}px ${settings.terminalPaddingX}px`,

    contain: 'paint',
    background: opacity === 100 ? background : `color-mix(in srgb, ${background} ${opacity}%, transparent)`,
    display: 'flex',
    flexDirection: 'column',
  }
}
