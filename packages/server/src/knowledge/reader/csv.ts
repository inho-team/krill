import { mark, plainOfMarks } from '../marks.js'

/** 행으로 나눈다. 따옴표 안의 쉼표와 줄바꿈, 두 번 적은 따옴표를 지킨다. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let at = 0
  while (at < text.length) {
    let value = ''
    if (text[at] === '"') {
      at++
      for (;;) {
        const close = text.indexOf('"', at)
        if (close < 0) {
          value += text.slice(at)
          at = text.length
          break
        }
        value += text.slice(at, close)
        at = close + 1
        if (text[at] !== '"') break
        value += '"'
        at++
      }
    }
    const rest = /[,\n]/g
    rest.lastIndex = at
    const end = rest.exec(text)?.index ?? text.length
    row.push(value + text.slice(at, end))
    at = end + 1
    if (text[end] !== ',') {
      rows.push(row)
      row = []
    } else if (at >= text.length) row.push('')
  }
  if (row.length) rows.push(row)
  return rows
}

/** 행마다 `머리글: 값`으로 펼친다. 행 번호는 머리글이 1인 표의 행 번호다. */
export function csvText(text: string): string {
  const [head = [], ...body] = parseCsv(plainOfMarks(text))
  const flat = (value: string) => value.replace(/\s+/g, ' ').trim()
  if (!body.length) return head.some(flat) ? mark('row', 1) + head.map(flat).join(', ') : ''
  const names = head.map((name, i) => flat(name) || `열 ${i + 1}`)
  const rows = body.map((row, i) => {
    const lines = row.flatMap((value, c) => (flat(value) ? [`${names[c] ?? `열 ${c + 1}`}: ${flat(value)}`] : []))
    return lines.length ? `${mark('row', i + 2)}${lines.join('\n')}\n\n` : ''
  })
  return rows.join('').trimEnd()
}
