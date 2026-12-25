import { parseColor, toHex } from './color.js'

const HEX = '#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})'
const BULLET = new RegExp(`^- \\*\\*color\\.[^*]+\\*\\*: \`(${HEX})\``, 'i')
const CELL = new RegExp(`^\`?(${HEX})\`?$`, 'i')
const YAML = new RegExp(`^( +)[^\\s:#][^:]*: *(['"]?)(${HEX})\\2 *(?: #.*)?$`, 'i')

/** 파일 머리의 `colors:` 바로 아래 한 단계만 읽는다. */
function fromHead(lines: string[]): string[] {
  if (lines[0] !== '---') return []
  const head = lines.slice(1, lines.indexOf('---', 1))
  const start = head.indexOf('colors:') + 1
  if (!start) return []
  const rest = head.slice(start)
  const end = rest.findIndex((l) => /^\S/.test(l))
  const body = end < 0 ? rest : rest.slice(0, end)
  const indent = /^ */.exec(body[0] ?? '')![0]
  return body.flatMap((l) => {
    const m = YAML.exec(l)
    return m?.[1] === indent ? [m[3]!] : []
  })
}

/** DESIGN.md의 색을 `#rrggbb`로 모은다. 읽는 형식: 머리의 colors, `- **color.…**: \`#…\`` 줄, 첫 칸이 color.인 표. */
export function readPalette(text: string): string[] {
  const lines = text.split(/\r?\n/)
  const body = lines.flatMap((l) => {
    if (!/^\| *color\./.test(l)) return BULLET.exec(l)?.[1] ?? []
    return l
      .split('|')
      .slice(2)
      .flatMap((c) => CELL.exec(c.trim())?.[1] ?? [])
  })
  const colors = [...fromHead(lines), ...body].map((c) => toHex(parseColor(c)!))
  if (!colors.length)
    throw new Error(
      'DESIGN.md에서 색을 찾지 못했다. 파일 머리의 colors, "- **color.이름**: `#rrggbb`" 줄, 첫 칸이 color.으로 시작하는 표를 읽는다.',
    )
  return [...new Set(colors)]
}
