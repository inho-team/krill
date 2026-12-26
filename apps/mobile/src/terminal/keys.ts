/** Keys missing from the phone keyboard (key-row in DESIGN.md). Shared by the terminal page and the app. */
export type Mod = 'ctrl' | 'alt'
/** A held modifier key. once applies only to the next key; lock stays until released. */
export type Latch = Record<Mod, 'off' | 'once' | 'lock'>
export const NO_LATCH: Latch = { ctrl: 'off', alt: 'off' }

const NEXT = { off: 'once', once: 'lock', lock: 'off' } as const
export const turnLatch = (l: Latch, mod: Mod): Latch => ({ ...l, [mod]: NEXT[l[mod]] })
/** The state after one use. */
export const usedLatch = (l: Latch): Latch => ({
  ctrl: l.ctrl === 'once' ? 'off' : l.ctrl,
  alt: l.alt === 'once' ? 'off' : l.alt,
})

const CURSOR = { up: 'A', down: 'B', right: 'C', left: 'D', end: 'F', home: 'H' } as const
const PAGE = { pageUp: 5, pageDown: 6 } as const
export type SpecialKey = keyof typeof CURSOR | keyof typeof PAGE | 'esc' | 'tab'

/** Turns a special key into the text a terminal takes. app is a program such as vim that asked for separate arrow keys (DECCKM). */
export function encodeKey(key: SpecialKey, l: Latch, app: boolean): string {
  const ctrl = l.ctrl !== 'off'
  const alt = l.alt !== 'off'
  const mod = 1 + (alt ? 2 : 0) + (ctrl ? 4 : 0)
  if (key === 'esc') return alt ? '\x1b\x1b' : '\x1b'
  if (key === 'tab') return alt ? '\x1b\t' : '\t'
  if (key in PAGE) return `\x1b[${PAGE[key as keyof typeof PAGE]}${mod > 1 ? `;${mod}` : ''}~`
  const end = CURSOR[key as keyof typeof CURSOR]
  if (mod > 1) return `\x1b[1;${mod}${end}`
  return `\x1b${app ? 'O' : '['}${end}`
}

/** Ctrl+character → control character (a–z, @[\]^_ and ?, space). undefined if there is none. */
export function ctrlChar(ch: string): string | undefined {
  const c = ch.toUpperCase().charCodeAt(0)
  if (c >= 64 && c <= 95) return String.fromCharCode(c - 64)
  return { '?': '\x7f', ' ': '\x00' }[ch]
}

/**
 * Applies held modifiers to typed text. They apply, and are released, only for a single character.
 * Pasted text and Hangul words are sent as is, and held keys stay held.
 */
export function applyLatch(l: Latch, data: string): { data: string; latch: Latch } {
  if ((l.ctrl === 'off' && l.alt === 'off') || data.length !== 1 || data > '\x7f') return { data, latch: l }
  const out = l.ctrl === 'off' ? data : (ctrlChar(data) ?? data)
  return { data: l.alt === 'off' ? out : `\x1b${out}`, latch: usedLatch(l) }
}
