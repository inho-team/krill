/** 폰 자판에 없는 키(DESIGN.md key-row). 터미널 페이지와 앱이 함께 쓴다. */
export type Mod = 'ctrl' | 'alt'
/** 눌러 둔 수식키. once는 다음 한 번만, lock은 풀 때까지 붙는다. */
export type Latch = Record<Mod, 'off' | 'once' | 'lock'>
export const NO_LATCH: Latch = { ctrl: 'off', alt: 'off' }

const NEXT = { off: 'once', once: 'lock', lock: 'off' } as const
export const turnLatch = (l: Latch, mod: Mod): Latch => ({ ...l, [mod]: NEXT[l[mod]] })
/** 한 번 쓴 뒤의 상태. */
export const usedLatch = (l: Latch): Latch => ({
  ctrl: l.ctrl === 'once' ? 'off' : l.ctrl,
  alt: l.alt === 'once' ? 'off' : l.alt,
})

const CURSOR = { up: 'A', down: 'B', right: 'C', left: 'D', end: 'F', home: 'H' } as const
const PAGE = { pageUp: 5, pageDown: 6 } as const
export type SpecialKey = keyof typeof CURSOR | keyof typeof PAGE | 'esc' | 'tab'

/** 특수 키를 터미널이 받는 글로 바꾼다. app은 vim처럼 화살표를 따로 받겠다고 한 프로그램이다(DECCKM). */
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

/** Ctrl+글자 → 제어 문자(a–z, @[\]^_ 와 ?, 공백). 해당하지 않으면 undefined다. */
export function ctrlChar(ch: string): string | undefined {
  const c = ch.toUpperCase().charCodeAt(0)
  if (c >= 64 && c <= 95) return String.fromCharCode(c - 64)
  return { '?': '\x7f', ' ': '\x00' }[ch]
}

/**
 * 친 글자에 눌러 둔 수식키를 붙인다. 글자 하나일 때만 붙이고 푼다.
 * 붙여 넣은 글과 한글 낱말은 그대로 보내고 눌러 둔 키도 남긴다.
 */
export function applyLatch(l: Latch, data: string): { data: string; latch: Latch } {
  if ((l.ctrl === 'off' && l.alt === 'off') || data.length !== 1 || data > '\x7f') return { data, latch: l }
  const out = l.ctrl === 'off' ? data : (ctrlChar(data) ?? data)
  return { data: l.alt === 'off' ? out : `\x1b${out}`, latch: usedLatch(l) }
}
