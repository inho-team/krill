import { ansiKeys, ThemeColors, type CustomTheme, type TerminalColors } from '@pitter/protocol'

function hex(value: unknown) {
  if (typeof value !== 'string') return
  const m = /^(?:#|0x)?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(value.trim())
  if (!m) return
  return (
    '#' +
    (m[1]!.length === 3
      ? m[1]!
          .split('')
          .map((c) => c + c)
          .join('')
      : m[1])
  )
}
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}
function ghostty(text: string) {
  const colors: TerminalColors = {}
  const names = new Map<string, keyof TerminalColors>([
    ['background', 'background'],
    ['foreground', 'foreground'],
    ['cursor-color', 'cursor'],
    ['cursor-text', 'cursorAccent'],
    ['selection-background', 'selectionBackground'],
    ['selection-foreground', 'selectionForeground'],
    ['bold-color', 'bold'],
  ])
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([a-z-]+)\s*=\s*(?:(\d+)\s*=\s*)?(\S+)\s*(?:#.*)?$/i.exec(line)
    if (!m) continue
    const key = m[1] === 'palette' ? ansiKeys[Number(m[2])] : names.get(m[1]!)
    const color = hex(m[3])
    if (key && color) colors[key] = color
  }
  return colors
}
async function warp(text: string) {
  const { parseDocument } = await import('yaml')
  const doc = parseDocument(text, { schema: 'failsafe', resolveKnownTags: false })
  if (doc.errors.length || doc.warnings.length) throw new Error('yaml')
  const data = record(doc.toJS({ maxAliasCount: 0 }))
  const colors: TerminalColors = {}
  const palette = record(data.terminal_colors)
  for (const [i, k] of ansiKeys.entries()) {
    const value = hex(record(i < 8 ? palette.normal : palette.bright)[ansiKeys[i % 8]!])
    if (value) colors[k] = value
  }
  for (const k of ['foreground', 'background', 'cursor'] as const) {
    const raw = data[k] ?? (k === 'cursor' ? data.accent : undefined)
    const gradient = record(raw)
    const color = hex(raw) ?? hex(gradient.top ?? gradient.bottom ?? gradient.left ?? gradient.right)
    if (color) colors[k] = color
  }
  return { colors, name: typeof data.name === 'string' ? data.name : undefined }
}
export async function readTheme(file: Pick<File, 'name' | 'size' | 'text'>): Promise<Omit<CustomTheme, 'id'>> {
  if (file.size > 262144) throw new Error('size')
  const text = await file.text()
  const base = file.name.replace(/\.(yaml|yml|ghostty|conf|json)$/i, '')
  let source: CustomTheme['source'] = 'ghostty'
  let terminal: unknown
  let name = base
  if (/\.ya?ml$/i.test(file.name) || /^terminal_colors\s*:/m.test(text)) {
    source = 'warp'
    const result = await warp(text)
    terminal = result.colors
    name = result.name || base
  } else if (/\.json$/i.test(file.name)) {
    const data = record(JSON.parse(text))
    source = 'manual'
    terminal = data.terminal ?? data
    if (typeof data.name === 'string') name = data.name
  } else terminal = ghostty(text)
  return {
    terminal: ThemeColors.parse(terminal),
    name: name
      .replace(/[\n\r\0]/g, ' ')
      .trim()
      .slice(0, 96),
    source,
  }
}
