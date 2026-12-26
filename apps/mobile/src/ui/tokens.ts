import { SKIN_COLORS, SKINS, type Skin, type SkinColors } from '@pitter/protocol'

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
    needSoft: '#2a2029',
    needLine: '#5b3a38',
    badgeFill: '#c9382c',
    badgeOn: '#ffffff',
    badgeWork: '#2d5bc9',
    badgeDone: '#1e7446',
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
    needSoft: '#fff3ee',
    needLine: '#f6cdbf',
    badgeFill: '#b3261e',
    badgeOn: '#ffffff',
    badgeWork: '#2d5bc9',
    badgeDone: '#1e7446',
  },
}
type Head = { headBar: string; headField: string; headOn: string; headMuted: string }
const head = (headBar: string, headField: string, headOn: string, headMuted: string): Head => ({
  headBar,
  headField,
  headOn,
  headMuted,
})
/**
 * Head of tab screens and the rail on wide screens. Phone only. The light theme uses the skin's top bar color (gray for the white skin, to separate it from the body).
 * The dark theme lowers it to a dark color to avoid glare.
 */
const HEAD: Record<Skin, Record<Theme, Head>> = {
  pitter: {
    dark: head('#1f2a40', '#333d51', '#fff8ef', '#b9c1cf'),
    light: head('#f07454', '#f59e87', '#111827', '#3a2220'),
  },
  navy: {
    dark: head('#1b2840', '#303b51', '#ffffff', '#b9c1cf'),
    light: head('#111827', '#303643', '#ffffff', '#c0cbdf'),
  },
  purple: {
    dark: head('#321c40', '#443051', '#ffffff', '#d6c3e0'),
    light: head('#39164b', '#533462', '#ffffff', '#e4c8ee'),
  },
  white: {
    dark: head('#2a2f3a', '#3d424c', '#ffffff', '#c2c5cc'),
    light: head('#eef0f3', '#ffffff', '#111827', '#515968'),
  },
  black: {
    dark: head('#000000', '#212121', '#ffffff', '#c2c2c2'),
    light: head('#000000', '#212121', '#ffffff', '#c2c2c2'),
  },
  blue: {
    dark: head('#17305e', '#2c436c', '#ffffff', '#bccbe8'),
    light: head('#1047ac', '#2f5fb7', '#ffffff', '#e0edff'),
  },
}

export type Palette = Record<keyof (typeof FIXED)['dark'] | keyof SkinColors | keyof Head | 'idle', string>
export type Theme = 'dark' | 'light'

const palette = (skin: Skin, theme: Theme): Palette => {
  const colors = SKIN_COLORS[skin][theme]
  return { ...FIXED[theme], ...HEAD[skin][theme], ...colors, idle: colors.muted }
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
  headBar: 'head.bar',
  headField: 'head.field',
  headOn: 'head.on',
  headMuted: 'head.muted',
  need: 'status.need',
  needBg: 'status.need-bg',
  needSoft: 'status.need-soft',
  needLine: 'status.need-line',
  badgeFill: 'badge.fill',
  badgeOn: 'badge.on',
  badgeWork: 'badge.work',
  badgeDone: 'badge.done',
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
  'radius.tile': 14,
  'radius.panel': 18,
  'size.avatar': 40,
  'size.fab': 56,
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

/** Text roles (DESIGN.md section 3). Weights 700 and 800 are only for tab titles, group names, speakers, and rows that need an answer. */
export const TYPE = {
  'screen-title': { fontSize: 22, fontWeight: '600', lineHeight: 28 },
  section: { fontSize: 14, fontWeight: '600', lineHeight: 20 },
  'row-title': { fontSize: 16, fontWeight: '600', lineHeight: 22 },
  body: { fontSize: 16, fontWeight: '400', lineHeight: 24 },
  support: { fontSize: 14, fontWeight: '400', lineHeight: 20 },
  caption: { fontSize: 12, fontWeight: '500', lineHeight: 16 },
  location: { fontSize: 12, fontWeight: '400', lineHeight: 16 },
  'head-title': { fontSize: 22, fontWeight: '800', lineHeight: 28 },
  group: { fontSize: 15, fontWeight: '700', lineHeight: 20 },
  list: { fontSize: 17, fontWeight: '400', lineHeight: 24 },
  'list-strong': { fontSize: 17, fontWeight: '700', lineHeight: 24 },
  name: { fontSize: 16, fontWeight: '700', lineHeight: 22 },
  preview: { fontSize: 15, fontWeight: '400', lineHeight: 21 },
  meta: { fontSize: 13, fontWeight: '400', lineHeight: 18 },
  badge: { fontSize: 13, fontWeight: '700', lineHeight: 18 },
} as const
