import { useCallback, useMemo, useRef, useState } from 'react'

/** One-shot latch for ctrl and alt. Applies only to the next typed character. */
export type KeyLatch = {
  ctrl: boolean
  alt: boolean
  toggle(key: 'ctrl' | 'alt'): void
  /** Returns the typed character with the latched modifiers applied, and releases the latch. */
  apply(data: string): string
}

/** Ctrl+character → control character (a–z, @[\]^_ and ?). Other characters stay as they are. */
export function ctrlChar(ch: string): string {
  if (ch.length !== 1) return ch
  const c = ch.toUpperCase().charCodeAt(0)
  if (c >= 64 && c <= 95) return String.fromCharCode(c - 64)
  if (ch === '?') return '\x7f'
  if (ch === ' ') return '\x00'
  return ch
}

export function useKeyLatch(): KeyLatch {
  const [state, setState] = useState({ ctrl: false, alt: false })
  // apply can be called several times within one render (fast typing), so it reads through a ref.
  const live = useRef(state)
  const update = useCallback((next: { ctrl: boolean; alt: boolean }) => {
    live.current = next
    setState(next)
  }, [])
  const toggle = useCallback((key: 'ctrl' | 'alt') => update({ ...live.current, [key]: !live.current[key] }), [update])
  const apply = useCallback(
    (data: string) => {
      const { ctrl, alt } = live.current
      // xterm sends empty text when a composition ends. Does not release the latched keys.
      if (!data || (!ctrl && !alt)) return data
      update({ ctrl: false, alt: false })
      let out = data
      if (ctrl) out = [...out].map(ctrlChar).join('')
      if (alt) out = `\x1b${out}`
      return out
    },
    [update],
  )
  return useMemo(() => ({ ...state, toggle, apply }), [state, toggle, apply])
}

const KEYS: { label: string; send?: string; latch?: 'ctrl' | 'alt' }[] = [
  { label: 'esc', send: '\x1b' },
  { label: 'ctrl', latch: 'ctrl' },
  { label: 'alt', latch: 'alt' },
  { label: 'tab', send: '\t' },
  { label: '↑', send: '\x1b[A' },
  { label: '↓', send: '\x1b[B' },
  { label: '⏎', send: '\r' },
]

/** The shortcut row under the mobile terminal (section 5.2): min width 44, h44, mono 13 blue. */
export function ShortcutKeys({ latch, onSend }: { latch: KeyLatch; onSend(data: string): void }) {
  return (
    <div
      data-shortcut-keys
      style={{
        flex: 'none',
        display: 'flex',
        justifyContent: 'space-between',
        // Keeps every key reachable in narrow split panes.
        overflowX: 'auto',
        scrollbarWidth: 'none',
        padding: '6px 8px 12px',
        borderTop: '1px solid var(--line)',
        background: 'var(--panel)',
      }}
    >
      {KEYS.map((k) => {
        const on = k.latch ? latch[k.latch] : undefined
        return (
          <button
            key={k.label}
            className="mono"
            aria-pressed={k.latch ? on : undefined}
            // A press does not take focus (the phone keyboard) away from the xterm input.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (k.latch ? latch.toggle(k.latch) : onSend(latch.apply(k.send!)))}
            style={{
              minWidth: 44,
              flex: 'none',
              height: 44,
              borderRadius: 8,
              fontSize: 13,
              color: 'var(--blue)',
              background: on ? 'var(--active)' : 'transparent',
            }}
          >
            {k.label}
          </button>
        )
      })}
    </div>
  )
}
