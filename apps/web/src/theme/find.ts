const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'
const FIRST = 0xac00
const LAST = 0xd7a3
/** Syllables per initial consonant (21 vowels x 28 finals). */
const PER_CHO = 588

const cho = (s: string) =>
  [...s]
    .map((c) => {
      const code = c.charCodeAt(0)
      return code >= FIRST && code <= LAST ? CHO[Math.floor((code - FIRST) / PER_CHO)]! : c
    })
    .join('')

const JONG = 'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'
/** For a double final: the consonant that stays and the one that moves to the next syllable. */
const SPLIT: Record<string, string> = {
  ㄳ: 'ㄱㅅ',
  ㄵ: 'ㄴㅈ',
  ㄶ: 'ㄴㅎ',
  ㄺ: 'ㄹㄱ',
  ㄻ: 'ㄹㅁ',
  ㄼ: 'ㄹㅂ',
  ㄽ: 'ㄹㅅ',
  ㄾ: 'ㄹㅌ',
  ㄿ: 'ㄹㅍ',
  ㅀ: 'ㄹㅎ',
  ㅄ: 'ㅂㅅ',
}

/** Jamo for when the last final is really the next initial, as in "할" while typing "하린". */
function carried(q: string): string | undefined {
  const code = q.charCodeAt(q.length - 1)
  if (!(code >= FIRST && code <= LAST)) return undefined
  const final = (code - FIRST) % 28
  if (!final) return undefined
  const jong = JONG[final - 1]!
  const [stay, next] = SPLIT[jong] ?? ['', jong]
  const rest = String.fromCharCode(code - final + (stay ? JONG.indexOf(stay) + 1 : 0))
  return (q.slice(0, -1) + rest).normalize('NFD') + String.fromCharCode(0x1100 + CHO.indexOf(next!))
}

/** Whether text contains the query. Also matches syllables still being composed ("바" for "박") and initials ("ㅂㅅ" for "박서"). */
export function finds(text: string, query: string): boolean {
  const q = query.trim().normalize('NFC').toLowerCase()
  if (!q) return true
  const s = text.normalize('NFC').toLowerCase()
  const jamo = s.normalize('NFD')
  const next = carried(q)
  return jamo.includes(q.normalize('NFD')) || (!!next && jamo.includes(next)) || cho(s).includes(q)
}
