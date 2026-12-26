import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { contrastOf, DEFAULT_SKIN, SKIN_NAMES, SKINS } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { ago, translator } from '../src/i18n/text'
import { COLOR_NAMES, groundInk, sidebarStatus, SIZES, SKIN_PALETTES, TYPE, type Palette } from '../src/ui/tokens'

const doc = readFileSync(fileURLToPath(import.meta.resolve('../../../DESIGN.md')), 'utf8')
const token = (name: string) =>
  doc.match(new RegExp(`^- \\*\\*${name.replaceAll('.', '\\.')}\\*\\*: \`([^\`]+)\``, 'm'))?.[1]

const row = (name: string) =>
  doc
    .split('\n')
    .find((l) => l.startsWith(`| ${name} |`))
    ?.split('|')
    .slice(2, -1)
    .map((c) => c.trim().replaceAll('`', ''))
const THEMES = ['dark', 'light'] as const
const KEYS = Object.keys(COLOR_NAMES) as (keyof Palette)[]

test('기본 스킨의 색은 DESIGN.md의 토큰과 같다', () => {
  for (const theme of THEMES)
    for (const key of KEYS)
      expect([theme, key, SKIN_PALETTES[DEFAULT_SKIN][theme][key]]).toEqual([
        theme,
        key,
        token(`color.${theme}.${COLOR_NAMES[key]}`),
      ])
})

test('스킨마다 다른 색은 DESIGN.md의 표와 같고 상태 색은 모든 스킨에서 같다', () => {
  expect(row('Token')).toEqual([...SKINS])
  for (const skin of SKINS) expect(row(skin)?.[0]).toBe(SKIN_NAMES[skin].ko)
  for (const theme of THEMES)
    for (const key of KEYS.filter((k) => k !== 'idle')) {
      const name = `color.${theme}.${COLOR_NAMES[key]}`
      const want = row(name) ?? SKINS.map(() => token(name))
      expect([name, ...SKINS.map((s) => SKIN_PALETTES[s][theme][key])]).toEqual([name, ...want])
    }
})

test('DESIGN.md의 대비 기준을 스킨 6개의 두 테마가 모두 넘는다', () => {
  const pairs = [...doc.matchAll(/^- color\.(dark|light)\.(\S+) on color\.\1\.(\S+): minimum ([\d.]+):1$/gm)]
  expect(pairs.length).toBeGreaterThan(100)
  const key = (name: string) => KEYS.find((k) => COLOR_NAMES[k] === name)!
  const short = SKINS.flatMap((skin) =>
    pairs.flatMap(([, theme, ink, ground, least]) => {
      const colors = SKIN_PALETTES[skin][theme as 'dark' | 'light']
      const got = contrastOf(colors[key(ink!)], colors[key(ground!)])
      return got < Number(least) ? [`${skin} ${theme} ${ink} on ${ground}: ${got.toFixed(2)}`] : []
    }),
  )
  expect(short).toEqual([])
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

test('모든 탐색 배경에서 상태 기호를 구별할 수 있다', () => {
  for (const id of SKINS)
    for (const theme of THEMES) {
      const c = SKIN_PALETTES[id][theme]
      for (const status of ['need', 'work', 'done', 'idle'] as const)
        expect(contrastOf(sidebarStatus(c, status), c.brandSide)).toBeGreaterThanOrEqual(4.5)
    }
})

test('안내 글은 스킨 색 바탕과 본문 바탕에서 모두 읽힌다', () => {
  const short = SKINS.flatMap((id) =>
    THEMES.flatMap((theme) =>
      [true, false].flatMap((side) => {
        const c = SKIN_PALETTES[id][theme]
        return Object.values(groundInk(side))
          .filter((ink) => contrastOf(c[ink], side ? c.brandSide : c.canvas) < 4.5)
          .map((ink) => `${id} ${theme} ${ink}`)
      }),
    ),
  )
  expect(short).toEqual([])
})
