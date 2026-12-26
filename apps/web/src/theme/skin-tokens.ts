import { contrastOf, mixColor, SKIN_COLORS, SKINS, type Skin } from '@pitter/protocol'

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
  const block = (selector: string, skin: Skin, theme: Theme, keep: (name: string) => boolean) =>
    `${selector} {\n${Object.entries(skinTokens(skin, theme))
      .filter(([name]) => keep(name))
      .map(([name, value]) => `  ${name}: ${value};\n`)
      .join('')}}\n`
  const navigation = (name: string) => name.startsWith('--brand-')
  const accent = (name: string) => name.startsWith('--skin-accent')
  // .kr에도 거는 색은 뿌리와 같은 자리마다 건다. 뒤에 오는 스킨이 기본 스킨을 덮는다.
  const both = (root: string, skin: Skin, keep: (name: string) => boolean) =>
    block(`${root},\n${root} .kr`, skin, 'dark', keep) +
    block(`${root}.light,\n${root}.light .kr,\n${root} .kr.light`, skin, 'light', keep)
  const root = ':where(:root)'
  return (
    '/* scripts/build-skins.ts가 만든다. 직접 고치지 않는다. 값은 packages/protocol/src/skins.ts에 있다. */\n' +
    both(root, SKINS[0], (name) => !navigation(name)) +
    SKINS.map((skin, i) => {
      if (i === 0) return block(root, skin, 'dark', navigation)
      const at = `:where(:root[data-skin='${skin}'])`
      return block(at, skin, 'dark', navigation) + both(at, skin, accent)
    }).join('')
  )
}
