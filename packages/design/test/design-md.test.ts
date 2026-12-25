import { readFileSync } from 'node:fs'
import { SKIN_COLORS, SKINS } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { readPalette } from '../src/index.js'

test('Pitter의 DESIGN.md에서 스킨 다섯 개의 색을 모두 읽는다', () => {
  const palette = readPalette(readFileSync(new URL('../../../DESIGN.md', import.meta.url), 'utf8'))
  const skins = SKINS.flatMap((s) => [...Object.values(SKIN_COLORS[s].dark), ...Object.values(SKIN_COLORS[s].light)])
  expect(skins.filter((c) => !palette.includes(c))).toEqual([])
  // 스킨 표에 없는 상태 색도 있다.
  expect(palette).toContain('#7fd1a0')
  expect(new Set(palette).size).toBe(palette.length)
  expect(palette.every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true)
})

test('파일 머리의 YAML 색을 읽는다', () => {
  const doc = `---
name: 예시
colors:
  primary: '#3182F6'
  canvas: "#fff"
  scrim: #00000080 # 덮개
  button:
    fill: '#abcdef'
type:
  size: '#123456'
---
# 예시
`
  expect(readPalette(doc)).toEqual(['#3182f6', '#ffffff', '#000000'])
  expect(readPalette(doc.replaceAll('\n', '\r\n'))).toEqual(['#3182f6', '#ffffff', '#000000'])
})

test('설명에 나온 색과 색이 아닌 토큰은 읽지 않는다', () => {
  const doc = `# 예시
- **color.accent**: \`#F07\` — 옛 값 \`#123456\`을 바꿨다
- **issue.main**: \`#abcabc\`
- 본문의 #123123
| Token | a | b |
|---|---|---|
| color.text | \`#111111\` | #222222 |
| 다른 줄 | \`#333333\` | |
`
  expect(readPalette(doc)).toEqual(['#ff0077', '#111111', '#222222'])
})

test('색이 없으면 빈 기준으로 넘기지 않고 멈춘다', () => {
  expect(() => readPalette('# 디자인\n\n파란색을 쓴다.')).toThrow(/색을 찾지 못했다/)
})
