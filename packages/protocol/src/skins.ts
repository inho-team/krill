/** A skin sets the colors of the navigation area and the accent color. The background and text of the body follow only the theme. */
export const SKINS = ['pitter', 'navy', 'purple', 'white', 'black', 'blue'] as const
export type Skin = (typeof SKINS)[number]
export const DEFAULT_SKIN: Skin = 'pitter'
export const isSkin = (v: unknown): v is Skin => (SKINS as readonly unknown[]).includes(v)

export const SKIN_NAMES: Record<Skin, { ko: string; en: string }> = {
  pitter: { ko: '주황', en: 'Orange' },
  navy: { ko: '남색', en: 'Navy' },
  purple: { ko: '보라색', en: 'Purple' },
  white: { ko: '흰색', en: 'White' },
  black: { ko: '검정색', en: 'Black' },
  blue: { ko: '파랑색', en: 'Blue' },
}

/** Converts only values saved by earlier versions. */
export function storedSkin(value: unknown): Skin {
  if (isSkin(value)) return value
  switch (value) {
    case 'graphite':
      return 'black'
    case 'plum':
      return 'purple'
    case 'sea':
      return 'blue'
    default:
      return DEFAULT_SKIN
  }
}

export type SkinColors = {
  /** Background of conversations and menus on wide screens. The phone uses canvas. */
  deep: string
  canvas: string
  raised: string
  card: string
  control: string
  lineSubtle: string
  lineControl: string
  strong: string
  body: string
  muted: string
  /** Background of accent buttons and the text on them. */
  accentFill: string
  accentOn: string
  /** Accent text and lines used directly on the background. Kept apart from fill so that they are not confused with status colors. */
  accentText: string
  brandBar: string
  brandSide: string
  brandSelected: string
  brandOn: string
  brandInk: string
  brandMuted: string
}

type Accent = Pick<SkinColors, 'accentFill' | 'accentOn' | 'accentText'>
type Navigation = Pick<SkinColors, 'brandBar' | 'brandSide' | 'brandSelected' | 'brandOn' | 'brandInk' | 'brandMuted'>
const CONTENT = {
  dark: {
    deep: '#0d1320',
    canvas: '#111827',
    raised: '#172033',
    card: '#1c2639',
    control: '#29354b',
    lineSubtle: '#2a3549',
    lineControl: '#77839a',
    strong: '#fff8ef',
    body: '#d8dbe2',
    muted: '#a3abba',
  },
  light: {
    deep: '#ffffff',
    canvas: '#ffffff',
    raised: '#ffffff',
    card: '#ffffff',
    control: '#eef0f3',
    lineSubtle: '#e2e5e9',
    lineControl: '#808691',
    strong: '#111827',
    body: '#333b4a',
    muted: '#5c6372',
  },
} satisfies Record<'dark' | 'light', Omit<SkinColors, keyof Navigation | keyof Accent>>
/** The orange of the logo. Also used by skins whose navigation color is achromatic or the logo's navy. */
const LOGO = {
  dark: { accentFill: '#f07454', accentOn: '#111827', accentText: '#ffcfae' },
  light: { accentFill: '#f07454', accentOn: '#111827', accentText: '#9c4a16' },
}
const ACCENT: Record<Skin, Record<'dark' | 'light', Accent>> = {
  pitter: LOGO,
  navy: LOGO,
  purple: {
    dark: { accentFill: '#b98ad6', accentOn: '#111827', accentText: '#e4c8ee' },
    light: { accentFill: '#744192', accentOn: '#ffffff', accentText: '#744192' },
  },
  white: LOGO,
  black: LOGO,
  blue: {
    dark: { accentFill: '#6fa0f2', accentOn: '#111827', accentText: '#b9d3ff' },
    light: { accentFill: '#1756ba', accentOn: '#ffffff', accentText: '#1756ba' },
  },
}
const NAVIGATION = {
  pitter: {
    brandBar: '#f07454',
    brandSide: '#ff9979',
    brandSelected: '#ffceb9',
    brandOn: '#111827',
    brandInk: '#20191a',
    brandMuted: '#512718',
  },
  navy: {
    brandBar: '#111827',
    brandSide: '#1b2840',
    brandSelected: '#394f73',
    brandOn: '#ffffff',
    brandInk: '#f5f8ff',
    brandMuted: '#c0cbdf',
  },
  purple: {
    brandBar: '#39164b',
    brandSide: '#4a205e',
    brandSelected: '#744192',
    brandOn: '#ffffff',
    brandInk: '#fcf5ff',
    brandMuted: '#e4c8ee',
  },
  white: {
    brandBar: '#ffffff',
    brandSide: '#ffffff',
    brandSelected: '#e1e5ec',
    brandOn: '#111827',
    brandInk: '#171b24',
    brandMuted: '#515968',
  },
  black: {
    brandBar: '#000000',
    brandSide: '#101010',
    brandSelected: '#3a3a3a',
    brandOn: '#ffffff',
    brandInk: '#f5f5f5',
    brandMuted: '#c2c2c2',
  },
  blue: {
    brandBar: '#1047ac',
    brandSide: '#1756ba',
    brandSelected: '#326dd0',
    brandOn: '#ffffff',
    brandInk: '#ffffff',
    brandMuted: '#e0edff',
  },
} satisfies Record<Skin, Navigation>
export const SKIN_COLORS = Object.fromEntries(
  SKINS.map((id) => [
    id,
    {
      dark: { ...CONTENT.dark, ...ACCENT[id].dark, ...NAVIGATION[id] },
      light: { ...CONTENT.light, ...ACCENT[id].light, ...NAVIGATION[id] },
    },
  ]),
) as Record<Skin, { dark: SkinColors; light: SkinColors }>

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))

/** The color from mixed with to by ratio (0–1). */
export function mixColor(from: string, to: string, ratio: number): string {
  const b = channels(to)
  const mixed = channels(from).map((v, i) => Math.round(v + (b[i]! - v) * ratio))
  return '#' + mixed.map((v) => v.toString(16).padStart(2, '0')).join('')
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

/** WCAG contrast (1–21). All colors are #rrggbb. */
export function contrastOf(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high! + 0.05) / (low! + 0.05)
}
