import { useCallback, useMemo, useRef, useState } from 'react'

/** ctrl·alt 한 번 걸림. 다음에 친 글자 하나에만 붙는다. */
export type KeyLatch = {
  ctrl: boolean
  alt: boolean
  toggle(key: 'ctrl' | 'alt'): void
  /** 친 글자에 걸린 수식키를 붙여 돌려주고 걸림을 푼다. */
  apply(data: string): string
}

/** Ctrl+글자 → 제어 문자(a–z, @[\]^_ 와 ?). 그 밖의 글자는 그대로 둔다. */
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
  // apply는 같은 렌더 안에서 여러 번 불릴 수 있어(빠른 입력) ref로 읽는다.
  const live = useRef(state)
  const update = useCallback((next: { ctrl: boolean; alt: boolean }) => {
    live.current = next
    setState(next)
  }, [])
  const toggle = useCallback((key: 'ctrl' | 'alt') => update({ ...live.current, [key]: !live.current[key] }), [update])
  const apply = useCallback(
    (data: string) => {
      const { ctrl, alt } = live.current
      // 빈 글은 xterm이 조합을 끝낼 때 보낸다. 걸린 키를 풀지 않는다.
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

/** 모바일 터미널 아래 단축키 줄(5.2절): 최소 폭 44, h44, mono 13 blue. */
export function ShortcutKeys({ latch, onSend }: { latch: KeyLatch; onSend(data: string): void }) {
  return (
    <div
      data-shortcut-keys
      style={{
        flex: 'none',
        display: 'flex',
        justifyContent: 'space-between',
        // 좁은 분할 칸에서도 모든 키에 닿게 한다.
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
            // 누를 때 xterm 입력란의 포커스(폰 키보드)를 뺏지 않는다.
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
