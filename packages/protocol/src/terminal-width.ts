// orca `src/shared/terminal/appearance/terminal-unicode-provider.ts`(MIT)에서 옮겼다. 고지는 packages/orca-client/NOTICE.md.
type Width = 0 | 1 | 2
type Provider = {
  readonly version: string
  wcwidth(codepoint: number): Width
  charProperties(codepoint: number, preceding: number): number
}
type Terminal = {
  unicode: { register(p: Provider): void; readonly versions: readonly string[]; activeVersion: string }
}

const VERSION = 'pitter-11-zwj'
const ZWJ = 0x200d
const widthOf = (properties: number) => ((properties >> 1) & 3) as Width
const join = (kind: number, width: Width) => ((kind & 0xffffff) << 3) | (width << 1) | 1

/**
 * 글자 폭을 유니코드 11로 재고, ZWJ로 이은 이모지를 한 글자로 센다. 기본값(6)은 요즘 이모지를 한 칸으로 재
 * 프로그램이 그린 자리와 어긋난다. 폭은 칸에 새겨지므로 출력을 쓰기 전에, unicode11 애드온을 붙인 뒤 부른다.
 * 화면과 데몬이 같은 폭을 써야 스냅샷의 커서가 맞는다.
 */
export function measureWideEmoji(terminal: Terminal): void {
  const { unicode } = terminal
  const core = terminal as { _core?: { unicodeService?: { _providers?: Record<string, Provider> } } }
  const base = core._core?.unicodeService?._providers?.['11']
  if (!base) {
    unicode.activeVersion = '11'
    return
  }
  if (!unicode.versions.includes(VERSION))
    unicode.register({
      version: VERSION,
      wcwidth: (c) => base.wcwidth(c),
      charProperties: (c, preceding) => {
        const width = widthOf(preceding)
        if (width > 0 && (c === ZWJ || (preceding >> 3 === ZWJ && base.wcwidth(c) > 0))) return join(c, width)
        return base.charProperties(c, preceding)
      },
    })
  unicode.activeVersion = VERSION
}
