import { terminalQuote } from './terminal-quote.js'
import {
  Clipboard,
  Copy,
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
import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { Terminal } from '@xterm/xterm'
import type { Pane, PitterStore, TerminalTab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { paneHint } from './pane-shortcuts.js'
import type { useTerminalChat } from './TerminalChat.js'
import './terminal-menu.css'

type Props = {
  point: { x: number; y: number; selection: string }
  term: Terminal
  tab: TerminalTab
  pane: Pane
  chat: ReturnType<typeof useTerminalChat>
  store: PitterStore
  dismiss(): void
  paste(): void
}

export function TerminalMenu({ point, term, tab, pane, chat, store, dismiss, paste }: Props) {
  const { t } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const { x, y, selection } = point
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
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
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
      data-danger={Icon === X || undefined}
      onPointerMove={(e) => {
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
  return createPortal(
    <div
      ref={box}
      role="menu"
      aria-label={t('term.menu')}
      className="terminal-menu"
      tabIndex={-1}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault()
          close()
          return
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
        e.preventDefault()
        const buttons = Array.from(e.currentTarget.querySelectorAll('button:not(:disabled)')) as HTMLButtonElement[]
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
      {row(Copy, t('agent.code.copy'), () => void copy(selection), !selection, mac ? '⌘C' : 'Ctrl+Shift+C')}
      {row(
        Quote,
        t('term.addToChat'),
        () => {
          const { quote, removed } = terminalQuote(pane.title, selection)
          if (removed) store.notify(t('term.removedHidden', { count: removed }))
          if (!quote) return
          chat.draft.setText((draft) => (draft.trimEnd() ? draft.trimEnd() + '\n\n' + quote : quote))
          chat.toggle()
        },
        !selection.trim() || !chat.target || chat.offline || chat.sending,
      )}
      {row(TextSelect, t('term.selectAll'), () => term.selectAll(), false, mac ? '⌘A' : 'Ctrl+Shift+A')}
      {row(Clipboard, t('space.paste'), paste, chat.offline, mac ? '⌘V' : 'Ctrl+V')}
      {chat.target &&
        !chat.offline &&
        row(MessageSquare, t('term.toChat'), chat.toggle, chat.sending, paneHint('chat'))}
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
      {chat.target && row(Copy, t('term.copySession'), () => void copy(chat.target!.sessionId))}
      {row(Copy, t('term.copyId'), () => void copy(pane.terminalId))}
      {multi && (
        <>
          <hr />
          {row(X, t('term.closePane'), () => store.closeTerminal(pane), chat.offline)}
        </>
      )}
      <hr />
      {row(Eraser, t('term.clear'), () => term.clear())}
    </div>,
    term.element?.closest('.kr') ?? document.body,
  )
}
