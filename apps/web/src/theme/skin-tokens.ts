import { contrastOf, mixColor, SKIN_COLORS, SKINS, type PitterSettings, type Skin } from '@pitter/protocol'

type Theme = 'dark' | 'light'

/** 글자가 놓이는 바탕마다 본문 기준(4.5:1)을 지키는 가장 옅은 회색. start는 바탕에 muted를 섞는 비율이다. */
function faded(muted: string, canvas: string, grounds: string[], start: number): string {
  for (let ratio = start; ratio < 1; ratio += 0.01) {
    const color = mixColor(canvas, muted, ratio)
    if (grounds.every((g) => contrastOf(color, g) >= 4.5)) return color
  }
  return muted
}

/**
 * 스킨 하나의 CSS 변수. 표에 없는 중간 색은 바탕에 글자색을 섞어 만든다.
 */
export function skinTokens(skin: Skin, theme: Theme): Record<`--${string}`, string> {
  const c = SKIN_COLORS[skin][theme]
  const ink = (ratio: number) => mixColor(c.canvas, c.strong, ratio)
  const over = (ratio: number) => mixColor(c.deep, c.strong, ratio)
  const dark = theme === 'dark'
  const grounds = [c.deep, c.canvas, c.raised, c.card, mixColor(c.canvas, c.control, dark ? 0 : 0.5)]
  return {
    '--bg': c.canvas,
    '--deep': c.deep,
    '--deep-raised': over(dark ? 0.055 : 0.04),
    '--deep-line': over(dark ? 0.08 : 0.105),
    '--deep-active': over(dark ? 0.15 : 0.05),
    // 밝은 테마에서 raised가 흰색이면 흰 대화와 이어져 보이므로 옆 패널에 회색을 옅게 넣는다.
    '--panel': c.raised === c.deep && !dark ? mixColor(c.canvas, c.control, 0.5) : c.raised,
    '--surface': c.card,
    '--hover': ink(0.075),
    '--active': c.control,
    '--line': c.lineSubtle,
    '--line2': ink(0.155),
    '--line3': ink(0.19),
    '--line4': ink(0.27),
    '--text': c.strong,
    '--text2': c.body,
    '--text3': ink(0.835),
    '--text4': ink(0.765),
    '--muted': c.muted,
    '--muted2': faded(c.muted, c.canvas, grounds, 0.86),
    '--muted3': faded(c.muted, c.canvas, grounds, 0.77),
    '--menu': dark ? ink(0.06) : c.card,
    '--taggray': ink(dark ? 0.14 : 0.062),
    '--skin-accent': c.accentText,
    '--skin-accent-fill': c.accentFill,
    '--skin-accent-on': c.accentOn,
    '--brand-bar': c.brandBar,
    '--brand-side': c.brandSide,
    '--brand-selected': c.brandSelected,
    '--brand-on': c.brandOn,
    '--brand-ink': c.brandInk,
    '--brand-muted': c.brandMuted,
    // 채널 화면의 고른 탭과 얼굴.
    '--pick': ink(dark ? 0.14 : 0.08),
  }
}

/** skins.css의 내용. 고치면 `pnpm --filter @pitter/web build:skins`로 다시 만든다. */
export function skinsCss(): string {
  const block = (selector: string, skin: Skin, theme: Theme, navigation: boolean) =>
    `${selector} {\n${Object.entries(skinTokens(skin, theme))
      .filter(([key]) => key.startsWith('--brand-') === navigation)
      .map(([name, value]) => `  ${name}: ${value};\n`)
      .join('')}}\n`
  const root = ':where(:root)'
  return (
    '/* scripts/build-skins.ts가 만든다. 직접 고치지 않는다. 값은 packages/protocol/src/skins.ts에 있다. */\n' +
    block(`${root},\n${root} .kr`, SKINS[0], 'dark', false) +
    block(`${root}.light,\n${root}.light .kr,\n${root} .kr.light`, SKINS[0], 'light', false) +
    SKINS.map((skin, i) => {
      const at = i === 0 ? root : `:where(:root[data-skin='${skin}'])`
      return block(at, skin, 'dark', true)
    }).join('')
  )
}

/** 밝은 바탕에서는 고른 강조색이 글자로 읽히지 않아 같은 계열의 짙은 색을 쓴다. */
const ACCENT_INK: Record<Exclude<PitterSettings['accent'], 'skin'>, string> = {
  '#E8B86B': '#7d5700',
  '#F07454': '#9c4a16',
  '#8FB4FF': '#2d5bc9',
  '#7FD1A0': '#1e7446',
}

/** 사용자가 고른 강조색. 고르지 않았으면 없다(스킨의 색을 따른다). */
export function pickedAccent(accent: PitterSettings['accent'], light: boolean) {
  if (accent === 'skin') return undefined
  return { text: light ? ACCENT_INK[accent] : accent, fill: accent, on: '#1a1408' }
}
