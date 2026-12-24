import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { ago, translator } from '../src/i18n/text'
import { COLOR_NAMES, PALETTES, SIZES, TYPE, type Palette } from '../src/ui/tokens'

const doc = readFileSync(fileURLToPath(import.meta.resolve('../../../DESIGN.md')), 'utf8')
const token = (name: string) =>
  doc.match(new RegExp(`^- \\*\\*${name.replaceAll('.', '\\.')}\\*\\*: \`([^\`]+)\``, 'm'))?.[1]

test('앱의 색은 DESIGN.md와 같다', () => {
  for (const theme of ['dark', 'light'] as const)
    for (const key of Object.keys(COLOR_NAMES) as (keyof Palette)[])
      expect([theme, key, PALETTES[theme][key]]).toEqual([theme, key, token(`color.${theme}.${COLOR_NAMES[key]}`)])
})

test('앱의 크기는 DESIGN.md와 같다', () => {
  for (const [name, px] of Object.entries(SIZES)) expect([name, `${px}px`]).toEqual([name, token(name)])
})

test('글자 크기와 굵기는 DESIGN.md의 표와 같다', () => {
  for (const [name, type] of Object.entries(TYPE)) {
    const cells = doc
      .split('\n')
      .find((l) => l.startsWith(`| ${name} |`))!
      .split('|')
      .map((c) => c.trim())
    expect([name, `${type.fontSize}px`, type.fontWeight]).toEqual([name, cells[4], cells[5]])
    expect(type.lineHeight / type.fontSize).toBeCloseTo(Number(cells[6]), 1)
  }
})

test('두 언어로 적고 지난 시간을 줄여 쓴다', () => {
  const ko = translator('ko')
  expect(ko('spaces.count', { n: 3 })).toBe('워크트리 3')
  expect(translator('en')('status.need')).toBe('Needs you')
  const min = 60_000
  expect([0, 5 * min, 120 * min, 50 * 60 * min].map((d) => ago(ko, 0, d))).toEqual(['지금', '5분', '2시간', '2일'])
})
