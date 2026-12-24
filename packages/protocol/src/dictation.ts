// 받아쓴 글과 앞뒤 글 사이의 빈칸. orca(MIT)의 dictation-transcript-spacing에서 옮겼다(출처: packages/orca-client/NOTICE.md).

// 한자·가나와 전각 문장 부호는 붙여 쓴다. 한글은 띄어 쓰므로 넣지 않는다.
const UNSPACED =
  /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\u30fb\u30fc\uff00-\uff9f\uffe0-\uffef]$/u
const BINDS_BEFORE = /^[,.;:!?%\u3002\uff0c\u3001\uff01\uff1f\uff1b\uff1a\uff09)\]}\u201d\u2019\u00bb]$/u
const BINDS_AFTER = /^[([{\uff08\u300a\u300c\u300e\u201c\u2018\u00ab\u201e]$/u
const opensQuote = (before: string) => /(^|[\s([{])["'`]$/.test(before)
const closesQuote = (after: string) => /^["'`]([^\p{L}\p{N}]|$)/u.test(after)

function touches(left: string, right: string): boolean {
  if (!left || !right || /\s$/.test(left) || /^\s/.test(right)) return true
  const last = Array.from(left.slice(-2)).at(-1) ?? ''
  const first = Array.from(right.slice(0, 2))[0] ?? ''
  return UNSPACED.test(last) || UNSPACED.test(first) || BINDS_BEFORE.test(first) || BINDS_AFTER.test(last)
}

/** 커서 앞뒤의 글에 맞춰 받아쓴 글에 빈칸을 붙인다. */
export function spaceDictation(before: string, said: string, after: string): string {
  const lead = opensQuote(before.slice(-2)) || touches(before, said) ? '' : ' '
  const trail = (closesQuote(after) && /["'`]/.test(before)) || touches(said, after) ? '' : ' '
  return lead + said + trail
}
