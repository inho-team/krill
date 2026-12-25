/**
 * 스킨 5개의 색. 맥·Windows 화면, 폰 앱이 함께 쓰는 하나뿐인 표다. 값의 뜻은 DESIGN.md에 있고 폰의 tokens 시험이 문서와 맞춘다.
 * 스킨은 색만 바꾼다. 상태 색(답 필요, 진행 중, 끝남, 위험)과 코드 색은 스킨에 넣지 않는다.
 */
export const SKINS = ['pitter', 'graphite', 'plum', 'sea', 'forest'] as const
export type Skin = (typeof SKINS)[number]
export const DEFAULT_SKIN: Skin = 'pitter'
export const isSkin = (v: unknown): v is Skin => (SKINS as readonly unknown[]).includes(v)

export const SKIN_NAMES: Record<Skin, { ko: string; en: string }> = {
  pitter: { ko: 'Pitter', en: 'Pitter' },
  graphite: { ko: '그래파이트', en: 'Graphite' },
  plum: { ko: '자두', en: 'Plum' },
  sea: { ko: '바다', en: 'Sea' },
  forest: { ko: '숲', en: 'Forest' },
}

export type SkinColors = {
  /** 넓은 화면의 대화와 메뉴 바탕. 폰은 canvas를 쓴다. */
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
  /** 강조 단추의 바탕과 그 위의 글자. */
  accentFill: string
  accentOn: string
  /** 바탕 위에 바로 쓰는 강조 글자·선. 상태 색과 헷갈리지 않게 fill과 따로 둔다. */
  accentText: string
  brandBar: string
  brandSide: string
  brandSelected: string
  brandOn: string
  brandInk: string
  brandMuted: string
}

export const SKIN_COLORS: Record<Skin, { dark: SkinColors; light: SkinColors }> = {
  // 로고의 남색 #111827, 코랄 #F07454, 크림 #FFF4E6.
  pitter: {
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
      accentFill: '#f07454',
      accentOn: '#111827',
      accentText: '#ffcfae',
      brandBar: '#1f2b45',
      brandSide: '#151e30',
      brandSelected: '#3a4a6b',
      brandOn: '#fff4e6',
      brandInk: '#fdf0e0',
      brandMuted: '#b9bfcc',
    },
    light: {
      deep: '#ffffff',
      canvas: '#fffaf3',
      raised: '#ffffff',
      card: '#ffffff',
      control: '#f5ecdf',
      lineSubtle: '#ece2d4',
      lineControl: '#8a8175',
      strong: '#111827',
      body: '#333b4a',
      muted: '#5c6372',
      accentFill: '#f07454',
      accentOn: '#111827',
      accentText: '#9c4a16',
      brandBar: '#111827',
      brandSide: '#fff1e0',
      brandSelected: '#1f2b45',
      brandOn: '#fff4e6',
      brandInk: '#1c2436',
      brandMuted: '#5f5f68',
    },
  },
  // 스킨이 생기기 전 웹의 중립 회색과 금색.
  graphite: {
    dark: {
      deep: '#151515',
      canvas: '#272727',
      raised: '#2d2d2d',
      card: '#313131',
      control: '#404040',
      lineSubtle: '#3a3a3a',
      lineControl: '#8c8c8c',
      strong: '#eeeeee',
      body: '#d4d4d4',
      muted: '#b4b4b4',
      accentFill: '#e8b86b',
      accentOn: '#1a1408',
      accentText: '#e8b86b',
      brandBar: '#3d3d3d',
      brandSide: '#2d2d2d',
      brandSelected: '#5a5a5a',
      brandOn: '#ffffff',
      brandInk: '#eeeeee',
      brandMuted: '#b4b4b4',
    },
    light: {
      deep: '#ffffff',
      canvas: '#fafaf8',
      raised: '#f3f3f0',
      card: '#ffffff',
      control: '#e4e8f3',
      lineSubtle: '#e2e2de',
      lineControl: '#85857e',
      strong: '#17181b',
      body: '#2a2c31',
      muted: '#5f646d',
      accentFill: '#e8b86b',
      accentOn: '#1a1408',
      accentText: '#7d5700',
      brandBar: '#3f4249',
      brandSide: '#ecece8',
      brandSelected: '#4b4f57',
      brandOn: '#ffffff',
      brandInk: '#24262b',
      brandMuted: '#5c6068',
    },
  },
  // 스킨이 생기기 전 폰 앱의 보라.
  plum: {
    dark: {
      deep: '#08090a',
      canvas: '#08090a',
      raised: '#101214',
      card: '#16181b',
      control: '#212429',
      lineSubtle: '#24272b',
      lineControl: '#6b7078',
      strong: '#f7f8f8',
      body: '#d0d6e0',
      muted: '#9197a1',
      accentFill: '#72407f',
      accentOn: '#ffffff',
      accentText: '#d9a9e4',
      brandBar: '#47204f',
      brandSide: '#342438',
      brandSelected: '#72407f',
      brandOn: '#ffffff',
      brandInk: '#f7eefa',
      brandMuted: '#d4bed9',
    },
    light: {
      deep: '#ffffff',
      canvas: '#f7f8f8',
      raised: '#ffffff',
      card: '#ffffff',
      control: '#eceef1',
      lineSubtle: '#e0e3e7',
      lineControl: '#7d838c',
      strong: '#08090a',
      body: '#33373e',
      muted: '#5c626b',
      accentFill: '#702979',
      accentOn: '#ffffff',
      accentText: '#702979',
      brandBar: '#682971',
      brandSide: '#f0e6f1',
      brandSelected: '#702979',
      brandOn: '#ffffff',
      brandInk: '#332238',
      brandMuted: '#684f6d',
    },
  },
  sea: {
    dark: {
      deep: '#061016',
      canvas: '#0a171f',
      raised: '#0f1f29',
      card: '#142732',
      control: '#1f3644',
      lineSubtle: '#203440',
      lineControl: '#6d8794',
      strong: '#f0f8fb',
      body: '#cbdbe2',
      muted: '#9bb0ba',
      accentFill: '#1c7488',
      accentOn: '#ffffff',
      accentText: '#7fd3e0',
      brandBar: '#0f4556',
      brandSide: '#0f2a36',
      brandSelected: '#1f6b7f',
      brandOn: '#ffffff',
      brandInk: '#e8f5f9',
      brandMuted: '#a9c6d0',
    },
    light: {
      deep: '#ffffff',
      canvas: '#f4f9fb',
      raised: '#ffffff',
      card: '#ffffff',
      control: '#e3edf1',
      lineSubtle: '#d8e4e9',
      lineControl: '#748991',
      strong: '#0a171f',
      body: '#2b3c45',
      muted: '#51646e',
      accentFill: '#0b6577',
      accentOn: '#ffffff',
      accentText: '#0b6577',
      brandBar: '#0d4f60',
      brandSide: '#e2f0f4',
      brandSelected: '#0b6577',
      brandOn: '#ffffff',
      brandInk: '#12303b',
      brandMuted: '#466069',
    },
  },
  // 강조는 '끝남'의 초록과 구분되게 연둣빛으로 둔다.
  forest: {
    dark: {
      deep: '#0a100b',
      canvas: '#101811',
      raised: '#162018',
      card: '#1b271d',
      control: '#29382b',
      lineSubtle: '#29362b',
      lineControl: '#7a8b7c',
      strong: '#f3f8f0',
      body: '#d0dace',
      muted: '#a2b0a2',
      accentFill: '#4f6b26',
      accentOn: '#ffffff',
      accentText: '#c3d67a',
      brandBar: '#24472c',
      brandSide: '#1a2e1e',
      brandSelected: '#3d6b3f',
      brandOn: '#ffffff',
      brandInk: '#eef7ea',
      brandMuted: '#b3c7b1',
    },
    light: {
      deep: '#ffffff',
      canvas: '#f6f9f4',
      raised: '#ffffff',
      card: '#ffffff',
      control: '#e6ede1',
      lineSubtle: '#dbe4d6',
      lineControl: '#7a8877',
      strong: '#101811',
      body: '#303b31',
      muted: '#556257',
      accentFill: '#4d6619',
      accentOn: '#ffffff',
      accentText: '#55660f',
      brandBar: '#25502f',
      brandSide: '#e6f0e2',
      brandSelected: '#2f6a3b',
      brandOn: '#ffffff',
      brandInk: '#1c3321',
      brandMuted: '#4c6150',
    },
  },
}

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))

/** from에 to를 ratio(0~1)만큼 섞은 색. */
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

/** WCAG 대비(1~21). 색은 모두 #rrggbb다. */
export function contrastOf(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high! + 0.05) / (low! + 0.05)
}
