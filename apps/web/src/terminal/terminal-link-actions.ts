import type { PitterSettings } from '@pitter/protocol'
import { WebLinksAddon } from '@xterm/addon-web-links'
import type { Terminal } from '@xterm/xterm'
import { linkAction, type LinkAction } from '../agent/LinkMenu.js'
import { worktreeOf, type PitterStore } from '../api/store.js'
import { fileProvider, type FileTarget } from './terminal-files.js'
import { browserUrl, openBrowserUrl, terminalClick } from './terminal-links.js'

export type TerminalLinkAction = LinkAction & { open: () => void }
type Options = {
  store: PitterStore
  hostId: string
  terminalId: string
  worktreeId: string | undefined
  cwd: () => string | undefined
  behavior: () => PitterSettings['terminalLinkClickBehavior']
  follow?: () => ((event: MouseEvent, url: string, source: 'terminal') => void) | undefined
  show: (action: TerminalLinkAction | undefined) => void
  unavailable: () => void
  /** The mouse entering and leaving a web link. */
  hover?: (uri: string | undefined) => void
  /** Pressing with Shift added opens it in the in-app browser. */
  inApp?: ((url: string) => void) | undefined
}

export function registerTerminalLinks(term: Terminal, options: Options) {
  const { store, hostId, terminalId, show } = options
  const ref = () => worktreeOf(store.get(), hostId, terminalId)?.worktreeId ?? options.worktreeId
  const el = term.element!
  const screen = el.querySelector('.xterm-screen')
  // When the pointer leaves, xterm clears the underline but remembers the last cell, and skips the link check on return to the same cell.
  // There is no public API, so the cache is cleared only when the current version has it.
  const resetCell = () => {
    type Core = { linkifier?: { _lastBufferCell?: unknown; _activeLine?: number; _clearCurrentLink?: () => void } }
    const links = (term as unknown as { _core?: Core })._core?.linkifier
    if (links && '_lastBufferCell' in links) {
      links._clearCurrentLink?.()
      links._lastBufferCell = undefined
      if ('_activeLine' in links) links._activeLine = -1
    }
  }
  let revision = 0
  let pending: TerminalLinkAction | undefined
  // xterm activates links on mouseup. A menu opened then would be closed at once by the click that follows.
  const click = () => {
    if (pending) show(pending)
    pending = undefined
  }
  // Saved before xterm clears the existing selection on mousedown. Moving away and back to the same link is still a drag.
  let start: { x: number; y: number } | undefined
  const clear = () => {
    start = undefined
  }
  const down = (e: MouseEvent) => {
    pending = undefined
    start = term.hasSelection() ? undefined : { x: e.clientX, y: e.clientY }
  }
  const move = (e: MouseEvent) => {
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4) clear()
  }
  const dismiss = () => {
    revision++
    pending = undefined
    clear()
    show(undefined)
  }
  screen?.addEventListener('mouseleave', resetCell)
  window.addEventListener('blur', resetCell)
  el.addEventListener('mousedown', down, true)
  el.addEventListener('click', click)
  document.addEventListener('mousemove', move)
  document.addEventListener('mouseup', clear)
  window.addEventListener('blur', clear)
  const scroll = term.onScroll(dismiss)
  const resize = term.onResize(dismiss)

  function activate(event: MouseEvent, target: FileTarget | string) {
    const anchor = term.textarea
    const mode = terminalClick(event, options.behavior(), typeof target === 'string')
    if (!anchor || mode === 'none') return
    if (!event.metaKey && !event.ctrlKey) {
      move(event)
      if (!start || term.hasSelection() || term.modes.mouseTrackingMode !== 'none') return
    }
    const worktreeId = ref()
    if (typeof target !== 'string' && (!worktreeId || worktreeId.startsWith('krill:'))) return
    event.preventDefault()
    const id = ++revision
    const tab = store.get().activeTabId
    const current = () =>
      id === revision &&
      ref() === worktreeId &&
      tab === store.get().activeTabId &&
      anchor.isConnected &&
      !anchor.closest('[inert]')
    const open = () => {
      show(undefined)
      if (!current()) return
      term.focus()
      if (typeof target === 'string')
        return event.shiftKey && options.inApp ? options.inApp(target) : openBrowserUrl(target)
      if (!worktreeId) return
      const { path, line, column } = target
      const slash = path.lastIndexOf('/')
      void store.client.files
        .list(hostId, worktreeId, slash < 0 ? '' : path.slice(0, slash))
        .then((entries) => entries.some((f) => !f.dir && !f.link && f.name === path.slice(slash + 1)))
        .catch(() => false)
        .then((found) => {
          if (!current()) return
          if (!found) return options.unavailable()
          store.openFile({ hostId, worktreeId }, path, undefined, line, column)
        })
    }
    const follow = options.follow?.()
    if (typeof target === 'string' && mode === 'open' && follow) {
      show(undefined)
      return follow(event, target, 'terminal')
    }
    if (mode === 'open') open()
    else pending = { ...linkAction(target, anchor, event), open }
  }
  const web = (event: MouseEvent, uri: string) => {
    const url = browserUrl(uri)
    if (url) activate(event, url)
  }
  const over = {
    hover: (_event: MouseEvent, uri: string) => options.hover?.(uri),
    leave: () => options.hover?.(undefined),
  }
  term.options.linkHandler = { activate: web, ...over }
  term.loadAddon(new WebLinksAddon(web, over))
  const files = term.registerLinkProvider(
    fileProvider(term, activate, () => {
      const id = ref()
      const root = store
        .get()
        .trees[hostId]?.flatMap((r) => r.worktrees)
        .find((w) => w.id === id)?.rootPath
      return { root, cwd: options.cwd() }
    }),
  )
  return () => {
    revision++
    screen?.removeEventListener('mouseleave', resetCell)
    window.removeEventListener('blur', resetCell)
    el.removeEventListener('mousedown', down, true)
    el.removeEventListener('click', click)
    document.removeEventListener('mousemove', move)
    document.removeEventListener('mouseup', clear)
    window.removeEventListener('blur', clear)
    scroll.dispose()
    resize.dispose()
    files.dispose()
  }
}
