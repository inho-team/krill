// 찾을 말로 나누기. SQLite의 기본 나누기는 두 글자 한국어 낱말을 찾지 못해 우리가 두 글자씩 끊어 넣는다.

/** 한자, 가나, 한글. 띄어쓰기만으로는 낱말을 가를 수 없는 글자다. */
const CJK = '\\u3400-\\u9fff\\u3040-\\u30ff\\uac00-\\ud7a3'
const RUN = new RegExp(`[${CJK}]+|[[\\p{L}\\p{N}]--[${CJK}]]+`, 'gv')
const isCjk = (run: string) => new RegExp(`^[${CJK}]`).test(run)

/** 글자 종류가 바뀌거나 띄어 쓴 곳에서 나눈다. `API는`은 `api`와 `는`이다. */
function runs(text: string): string[] {
  const flat = text
    .normalize('NFC')
    .toLowerCase()
    // PDF는 낱말 가운데에서 줄이 바뀐다.
    .replace(/([가-힣])\n(?=[가-힣])/g, '$1')
  return flat.match(RUN) ?? []
}

function grams(run: string): string[] {
  if (!isCjk(run) || run.length === 1) return [run]
  return Array.from({ length: run.length - 1 }, (_, i) => run.slice(i, i + 2))
}

/** 색인에 넣을 글. */
export const indexWords = (text: string) => runs(text).flatMap(grams).join(' ')

/** 물을 때 찾을 두 글자들. 한 글자는 거의 조사라 그것밖에 없을 때만 쓴다. */
export function askWords(question: string): string[] {
  const all = [...new Set(runs(question).flatMap(grams))]
  const long = all.filter((w) => w.length > 1)
  return long.length ? long : all
}

const quoted = (word: string) => `"${word}"`
/** 어느 하나라도 든 조각. 낱말에는 글자와 숫자만 있어 FTS5 문법이 끼어들지 못한다. */
export const anyOf = (words: string[]) => words.map(quoted).join(' OR ')

/** 적은 낱말이 모두 든 조각. 한 글자 낱말은 그 글자로 시작하는 말을 찾는다. 찾을 말이 없으면 undefined. */
export function allOf(text: string): string | undefined {
  const parts = runs(text).map((run) =>
    isCjk(run) && run.length === 1 ? `${quoted(run)}*` : quoted(grams(run).join(' ')),
  )
  return parts.length ? parts.join(' AND ') : undefined
}
