/** DESIGN.md의 값. test/tokens.test.ts가 문서와 같은지 확인한다. */
const dark = {
  canvas: '#08090a',
  raised: '#101214',
  card: '#16181b',
  control: '#212429',
  lineSubtle: '#24272b',
  lineControl: '#6b7078',
  strong: '#f7f8f8',
  body: '#d0d6e0',
  muted: '#9197a1',
  accentFill: '#e8b86b',
  accentOn: '#1b1306',
  accentText: '#e8b86b',
  need: '#ff9a90',
  needBg: '#2c1614',
  work: '#8fb4ff',
  done: '#7fd1a0',
  idle: '#9197a1',
  dangerFill: '#c9382c',
  dangerOn: '#ffffff',
}
export type Palette = typeof dark

const light: Palette = {
  canvas: '#f7f8f8',
  raised: '#ffffff',
  card: '#ffffff',
  control: '#eceef1',
  lineSubtle: '#e0e3e7',
  lineControl: '#7d838c',
  strong: '#08090a',
  body: '#33373e',
  muted: '#5c626b',
  accentFill: '#e8b86b',
  accentOn: '#1b1306',
  accentText: '#7a5200',
  need: '#b3261e',
  needBg: '#fdeae8',
  work: '#2d5bc9',
  done: '#1e7446',
  idle: '#5c626b',
  dangerFill: '#b3261e',
  dangerOn: '#ffffff',
}

export const PALETTES = { dark, light }

/** DESIGN.md의 토큰 이름. */
export const COLOR_NAMES: Record<keyof Palette, string> = {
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
  need: 'status.need',
  needBg: 'status.need-bg',
  work: 'status.work',
  done: 'status.done',
  idle: 'status.idle',
  dangerFill: 'danger.fill',
  dangerOn: 'danger.on',
}

export const SIZES = {
  'radius.control': 8,
  'radius.card': 12,
  'size.avatar': 40,
  'size.icon': 24,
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
