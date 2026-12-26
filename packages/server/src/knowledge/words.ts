// Splits into words to search. SQLite's default splitting cannot find two-character Korean words, so we index them in pairs of characters.

/** Chinese characters, kana and Hangul: characters whose words cannot be split by spaces alone. */
const CJK = '\\u3400-\\u9fff\\u3040-\\u30ff\\uac00-\\ud7a3'
const RUN = new RegExp(`[${CJK}]+|[[\\p{L}\\p{N}]--[${CJK}]]+`, 'gv')
const isCjk = (run: string) => new RegExp(`^[${CJK}]`).test(run)

/** Splits where the kind of character changes or at spaces. `API는` becomes `api` and `는`. */
function runs(text: string): string[] {
  const flat = text
    .normalize('NFC')
    .toLowerCase()
    // PDFs break lines in the middle of words.
    .replace(/([가-힣])\n(?=[가-힣])/g, '$1')
  return flat.match(RUN) ?? []
}

function grams(run: string): string[] {
  if (!isCjk(run) || run.length === 1) return [run]
  return Array.from({ length: run.length - 1 }, (_, i) => run.slice(i, i + 2))
}

/** Text to put in the index. */
export const indexWords = (text: string) => runs(text).flatMap(grams).join(' ')

/** Two-character pairs to search when asking. Single characters are almost always particles, so they are used only when there is nothing else. */
export function askWords(question: string): string[] {
  const all = [...new Set(runs(question).flatMap(grams))]
  const long = all.filter((w) => w.length > 1)
  return long.length ? long : all
}

const quoted = (word: string) => `"${word}"`
/** Excerpts containing any of them. Words have only letters and digits, so FTS5 syntax cannot get in. */
export const anyOf = (words: string[]) => words.map(quoted).join(' OR ')

/** Excerpts containing all the words typed. A one-character word finds words that start with it. undefined if there is nothing to search for. */
export function allOf(text: string): string | undefined {
  const parts = runs(text).map((run) =>
    isCjk(run) && run.length === 1 ? `${quoted(run)}*` : quoted(grams(run).join(' ')),
  )
  return parts.length ? parts.join(' AND ') : undefined
}
