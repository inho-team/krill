// Ported from orca `src/shared/terminal/appearance/terminal-unicode-provider.ts` (MIT). See packages/orca-client/NOTICE.md for the notice.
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
 * Measures character width with Unicode 11 and counts emoji joined with ZWJ as one character. The default (6) measures recent emoji as one cell,
 * which does not match where programs draw. Widths are stored in the cells, so call this after attaching the unicode11 addon and before writing output.
 * The screen and the daemon must use the same widths for the cursor in snapshots to match.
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
