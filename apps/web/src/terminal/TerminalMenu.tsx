import { isOrcaTerminal } from '../api/terminal-id.js'
import {
  buildAgentSessionForkPrompt,
  buildBoundedSessionTranscript,
  readTerminalContextText,
} from './session-context.js'
import { forkSource, type Fork } from './session-fork.js'
import { QuickMenu } from './QuickMenu.js'
import { Play } from 'lucide-react'
import { resetInputModes } from './input-modes.js'
import { QuoteMenu } from './QuoteMenu.js'
import { quoteTargets } from './quote-targets.js'
import { terminalQuote } from './terminal-quote.js'
import {
  ChevronRight,
  ExternalLink,
  Globe,
  Link,
  Pencil,
  Clipboard,
  Copy,
  ClipboardCopy,
  MessageSquarePlus,
  GitFork,
  RotateCcw,
  Eraser,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelBottomClose,
  PanelRightClose,
  PanelsTopLeft,
  Quote,
  TextSelect,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useLayoutEffect, useRef, useState, useMemo } from 'react'
import { createPortal } from 'react-dom'
import type { Terminal } from '@xterm/xterm'
import type { Pane, PitterStore, TerminalTab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { paneHint } from './pane-shortcuts.js'
import type { useTerminalChat } from './TerminalChat.js'
import './terminal-menu.css'

type Props = {
  point: { x: number; y: number; selection: string; link?: string | undefined }
  term: Terminal
  tab: TerminalTab
  pane: Pane
  chat: ReturnType<typeof useTerminalChat>
  store: PitterStore
  editTitle: (() => void) | undefined
  handoff(): void
  fork(source: Fork): void
  addQuick(hostId: string): void
  clearTitle(): void
  dismiss(): void
  paste(): void
}

export function TerminalMenu({
  point,
  term,
  tab,
  pane,
  chat,
  store,
  dismiss,
  paste,
  editTitle,
  clearTitle,
  handoff,
  fork,
  addQuick,
}: Props) {
  const { t } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const { x, y, selection, link } = point
  const [submenu, setSubmenu] = useState<'keyboard' | 'pointer' | 'quickKeys' | 'quickHover'>()
  const quick = submenu === 'quickKeys' || submenu === 'quickHover'
  const showChatActions = chat.target && !chat.offline
  const play = useRef<HTMLButtonElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  // Keeps the menu from closing because of rows crossed while moving diagonally to a submenu.
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const keepOpen = () => {
    clearTimeout(closing.current)
    closing.current = undefined
  }
  useLayoutEffect(() => () => clearTimeout(closing.current), [])
  const [choices] = useState(() => quoteTargets(store, pane))
  const { quote, removed } = useMemo(
    () => terminalQuote(pane.paneTitle ?? pane.title, selection),
    [pane.paneTitle, pane.title, selection],
  )
  const mac = navigator.platform.startsWith('Mac')
  const multi = tab.panes.length > 1
  const close = () => {
    dismiss()
    term.focus()
  }
  useLayoutEffect(() => {
    const menu = box.current!
    const place = () => {
      menu.style.left = Math.max(6, Math.min(x, innerWidth - menu.offsetWidth - 6)) + 'px'
      menu.style.top = Math.max(6, Math.min(y, innerHeight - menu.offsetHeight - 6)) + 'px'
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(menu)
    menu.focus({ preventScroll: true })
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [x, y])
  useLayoutEffect(() => {
    const outside = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) dismiss()
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('focusin', outside, true)
    window.addEventListener('blur', dismiss)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('focusin', outside, true)
      window.removeEventListener('blur', dismiss)
    }
  }, [dismiss])
  const changeBuffer = (action: 'clear' | 'reset') => {
    if (action === 'clear') {
      term.clear()
      term.scrollToBottom()
    } else {
      const host = store.get().hosts.find((h) => h.id === pane.hostId)?.terminalHost
      term.write(resetInputModes(host === 'windows' || host === 'cmd'))
    }
    void store.changeBuffer(pane, action).catch(() => store.notify(t('term.bufferLocal')))
  }
  const context = (create: boolean) => {
    const capturedText = readTerminalContextText(term)
    if (create) {
      const source = forkSource(store, pane, chat.target?.agent)
      const prompt = buildAgentSessionForkPrompt({
        capturedText,
        sourceLabel: pane.terminalId,
        agentLabel: source.agent,
      })
      if (!prompt) return store.notify(t('fork.empty'))
      fork({ ...source, prompt })
    } else {
      const transcript = buildBoundedSessionTranscript(capturedText)
      if (!transcript) return store.notify(t('fork.empty'))
      void copy(transcript, true)
    }
  }
  const copy = async (text: string, contextCopied = false) => {
    try {
      await navigator.clipboard.writeText(text)
      if (contextCopied) store.notify(t('fork.copied'), 'info')
    } catch {
      store.notify(new Error(t('notes.copyFailed')))
    }
  }
  const row = (Icon: LucideIcon, label: string, run: () => void, disabled = false, hint?: string) => (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      tabIndex={-1}
      data-danger={label === t('term.closePane') || undefined}
      onPointerMove={(e) => {
        if (submenu && !closing.current) {
          closing.current = setTimeout(() => {
            closing.current = undefined
            setSubmenu(undefined)
          }, 240)
        }
        if (document.activeElement !== e.currentTarget) e.currentTarget.focus({ preventScroll: true })
      }}
      onClick={() => {
        close()
        run()
      }}
    >
      <Icon size={15} strokeWidth={1.5} aria-hidden />
      {label}
      {hint && <span aria-hidden>{hint}</span>}
    </button>
  )
  const linkActions = () =>
    link && (
      <>
        {window.pitter?.browser &&
          row(Globe, t('term.openInApp'), () => void store.openBrowser(link).catch(store.notify))}
        {row(ExternalLink, t('term.openOutside'), () => void window.open(link, '_blank', 'noopener,noreferrer'))}
        {row(Link, t('term.copyLink'), () => void copy(link))}
        <hr />
      </>
    )
  const quoteActions = () => (
    <>
      <button
        ref={trigger}
        role="menuitem"
        type="button"
        aria-haspopup="menu"
        aria-expanded={!!submenu && !quick}
        tabIndex={-1}
        disabled={!quote || chat.offline || (!choices.engines.length && !choices.targets.length)}
        onPointerMove={(e) => {
          e.currentTarget.focus({ preventScroll: true })
          keepOpen()
          setSubmenu('pointer')
        }}
        onClick={() => setSubmenu('keyboard')}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault()
            setSubmenu('keyboard')
          }
        }}
      >
        <Quote size={15} strokeWidth={1.5} aria-hidden />
        {t('term.addToChat')}
        <ChevronRight className="quote-chevron" size={14} aria-hidden />
      </button>
      {submenu && !quick && (
        <QuoteMenu
          keepOpen={keepOpen}
          choices={choices}
          keyboard={submenu === 'keyboard'}
          removed={removed}
          back={() => {
            setSubmenu(undefined)
            trigger.current?.focus()
          }}
          choose={(add) => {
            close()
            if (!add(quote)) store.notify(t('term.quoteFailed'))
          }}
        />
      )}
    </>
  )
  const quickActions = () => (
    <>
      <button
        ref={play}
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={quick}
        tabIndex={-1}
        disabled={chat.offline || !isOrcaTerminal(pane.terminalId)}
        onPointerMove={(e) => {
          keepOpen()
          e.currentTarget.focus({ preventScroll: true })
          setSubmenu('quickHover')
        }}
        onClick={() => setSubmenu('quickKeys')}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault()
            setSubmenu('quickKeys')
          }
        }}
      >
        <Play size={15} fill="currentColor" strokeWidth={0} aria-hidden />
        {t('quick.menu')}
        <ChevronRight className="quote-chevron" size={14} aria-hidden />
      </button>
      {quick && (
        <QuickMenu
          store={store}
          pane={pane}
          agents={choices.engines}
          keyboard={submenu === 'quickKeys'}
          keepOpen={keepOpen}
          back={() => {
            setSubmenu(undefined)
            play.current?.focus()
          }}
          add={(owner) => {
            close()
            addQuick(owner)
          }}
          run={(data) => {
            close()
            term.input(data, true)
          }}
          close={close}
        />
      )}
    </>
  )
  return createPortal(
    <div
      ref={box}
      role="menu"
      aria-label={t('term.menu')}
      className="terminal-menu"
      tabIndex={-1}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        keepOpen()
        e.stopPropagation()
        if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault()
          close()
          return
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
        e.preventDefault()
        const owner = (e.target as Element).closest('[role=menu]') ?? e.currentTarget
        if (owner === box.current) setSubmenu(undefined)
        const buttons = Array.from(owner.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled)'))
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
        const next =
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? -1
              : e.key === 'ArrowDown'
                ? (i + 1) % buttons.length
                : i <= 0
                  ? -1
                  : i - 1
        buttons.at(next)?.focus()
      }}
    >
      {linkActions()}
      {row(Copy, t('agent.code.copy'), () => void copy(selection), !selection, mac ? '⌘C' : 'Ctrl+Shift+C')}
      {quoteActions()}
      {row(TextSelect, t('term.selectAll'), () => term.selectAll(), false, mac ? '⌘A' : 'Ctrl+Shift+A')}
      {row(Clipboard, t('space.paste'), paste, chat.offline, mac ? '⌘V' : 'Ctrl+V')}
      {quickActions()}
      {showChatActions && row(MessageSquarePlus, t('handoff.menu'), handoff, chat.sending)}
      {row(GitFork, t('fork.menu'), () => context(true))}
      {row(ClipboardCopy, t('fork.copy'), () => context(false))}
      {showChatActions && row(MessageSquare, t('term.toChat'), chat.toggle, chat.sending, paneHint('chat'))}
      <hr />
      {row(
        PanelRightClose,
        t('term.splitRight'),
        () => void store.splitPane(tab.id, 'right', pane).catch(store.notify),
        chat.offline,
        paneHint('right'),
      )}
      {row(
        PanelBottomClose,
        t('term.splitDown'),
        () => void store.splitPane(tab.id, 'down', pane).catch(store.notify),
        chat.offline,
        paneHint('down'),
      )}
      {multi && !tab.zoomed && row(PanelsTopLeft, t('tabs.equalize'), () => store.equalizePanes(tab.id))}
      {multi &&
        row(
          tab.zoomed ? Minimize2 : Maximize2,
          t(tab.zoomed ? 'term.collapse' : 'term.expand'),
          () => store.togglePaneZoom(tab.id),
          false,
          paneHint('zoom'),
        )}
      <hr />
      {editTitle && row(Pencil, t('term.setTitle'), editTitle)}
      {editTitle && pane.paneTitle && row(X, t('term.clearTitle'), clearTitle)}
      {chat.target && row(Copy, t('term.copySession'), () => void copy(chat.target!.sessionId))}
      {row(Copy, t('term.copyId'), () => void copy(pane.terminalId))}
      {multi && (
        <>
          <hr />
          {row(X, t('term.closePane'), () => void store.endTerminal(pane), chat.offline)}
        </>
      )}
      <hr />
      {row(Eraser, t('term.clear'), () => changeBuffer('clear'))}
      {row(RotateCcw, t('term.reset'), () => changeBuffer('reset'))}
    </div>,
    term.element?.closest('.kr') ?? document.body,
  )
}
