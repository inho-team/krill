import { contrastOf, SKIN_COLORS, SKINS, type Skin, type SkinColors } from '@pitter/protocol'

/** DESIGN.md의 값. test/tokens.test.ts가 문서와 같은지 확인한다. 스킨마다 다른 색은 데스크톱과 함께 쓰는 @pitter/protocol의 표에 있다. */
const FIXED = {
  dark: {
    need: '#ff9a90',
    needBg: '#2c1614',
    work: '#8fb4ff',
    done: '#7fd1a0',
    dangerFill: '#c9382c',
    dangerOn: '#ffffff',
    codeKeyword: '#c9a2f2',
    codeString: '#7fd1a0',
    codeNumber: '#e8c468',
    codeCall: '#8fb4ff',
    codeComment: '#8d939d',
    diffAdd: '#10271a',
    diffDel: '#331715',
  },
  light: {
    need: '#b3261e',
    needBg: '#fdeae8',
    work: '#2d5bc9',
    done: '#1e7446',
    dangerFill: '#b3261e',
    dangerOn: '#ffffff',
    codeKeyword: '#7442b8',
    codeString: '#1a6b40',
    codeNumber: '#7a5200',
    codeCall: '#2d5bc9',
    codeComment: '#5c626b',
    diffAdd: '#e3f5ea',
    diffDel: '#fdeae8',
  },
}
export type Palette = Record<keyof (typeof FIXED)['dark'] | keyof SkinColors | 'idle', string>
export type Theme = 'dark' | 'light'

const palette = (skin: Skin, theme: Theme): Palette => {
  const colors = SKIN_COLORS[skin][theme]
  return { ...FIXED[theme], ...colors, idle: colors.muted }
}
/** 스킨과 테마마다 하나. 같은 조합은 늘 같은 객체라 화면이 헛되이 다시 그려지지 않는다. */
export const SKIN_PALETTES = Object.fromEntries(
  SKINS.map((skin) => [skin, { dark: palette(skin, 'dark'), light: palette(skin, 'light') }]),
) as Record<Skin, Record<Theme, Palette>>

/** DESIGN.md의 토큰 이름. */
export const COLOR_NAMES: Record<keyof Palette, string> = {
  deep: 'bg.deep',
  canvas: 'bg.canvas',
  raised: 'bg.raised',
  card: 'bg.card',
  control: 'bg.control',
  lineSubtle: 'line.subtle',
  lineControl: 'line.control',
  strong: 'text.strong',
  body: 'text.body',
  muted: 'text.muted',
  accentFill: 'accent.fill',
  accentOn: 'accent.on',
  accentText: 'accent.text',
  brandBar: 'brand.bar',
  brandSide: 'brand.side',
  brandSelected: 'brand.selected',
  brandOn: 'brand.on',
  brandInk: 'brand.ink',
  brandMuted: 'brand.muted',
  need: 'status.need',
  needBg: 'status.need-bg',
  work: 'status.work',
  done: 'status.done',
  idle: 'status.idle',
  dangerFill: 'danger.fill',
  dangerOn: 'danger.on',
  codeKeyword: 'code.keyword',
  codeString: 'code.string',
  codeNumber: 'code.number',
  codeCall: 'code.call',
  codeComment: 'code.comment',
  diffAdd: 'diff.add.bg',
  diffDel: 'diff.del.bg',
}

export const SIZES = {
  'radius.control': 8,
  'radius.card': 12,
  'size.avatar': 40,
  'size.icon': 24,
  'size.list': 320,
  'size.rail': 76,
  'size.row.bot': 84,
  'size.tabbar': 56,
  'size.touch': 48,
  'space.1': 4,
  'space.2': 8,
  'space.3': 12,
  'space.4': 16,
  'space.6': 24,
  'space.8': 32,
} as const

/** 글자 역할(DESIGN.md 3절). 굵기는 400, 500, 600만 쓴다. */
export const TYPE = {
  'screen-title': { fontSize: 22, fontWeight: '600', lineHeight: 28 },
  section: { fontSize: 14, fontWeight: '600', lineHeight: 20 },
  'row-title': { fontSize: 16, fontWeight: '600', lineHeight: 22 },
  body: { fontSize: 16, fontWeight: '400', lineHeight: 24 },
  support: { fontSize: 14, fontWeight: '400', lineHeight: 20 },
  caption: { fontSize: 12, fontWeight: '500', lineHeight: 16 },
  location: { fontSize: 12, fontWeight: '400', lineHeight: 16 },
} as const

/** 상태 모양은 유지하고, 배경에 묻히는 경우 탐색 글자색을 쓴다. */
export function sidebarStatus(colors: Palette, status: 'need' | 'work' | 'done' | 'idle') {
  return contrastOf(colors[status], colors.brandSide) >= 4.5 ? colors[status] : colors.brandInk
}

/** 바탕에 맞는 글자색. 스킨 색 바탕에서는 테마의 글자색이 묻힐 수 있어 탐색 글자색을 쓴다. */
export const groundInk = (side: boolean) =>
  side
    ? ({ strong: 'brandInk', body: 'brandInk', muted: 'brandMuted' } as const)
    : ({ strong: 'strong', body: 'body', muted: 'muted' } as const)
