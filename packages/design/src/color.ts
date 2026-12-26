export type Rgba = { r: number; g: number; b: number; a: number }

const part = (s: string, whole: number) => (s.endsWith('%') ? (Number(s.slice(0, -1)) / 100) * whole : Number(s))

function hex(s: string): Rgba | undefined {
  const digits = s.length <= 4 ? [...s].map((c) => c + c).join('') : s
  if (!/^([0-9a-f]{6}|[0-9a-f]{8})$/.test(digits)) return undefined
  const [r, g, b, a = 255] = digits.match(/../g)!.map((v) => Number.parseInt(v, 16))
  return { r: r!, g: g!, b: b!, a: a / 255 }
}

/** Reads a color given by getComputedStyle. undefined for colors that cannot be converted exactly, such as non-sRGB ones. */
export function parseColor(text: string): Rgba | undefined {
  const s = text.trim().toLowerCase()
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
  if (s.startsWith('#')) return hex(s.slice(1))
  const m = /^(rgba?|color)\((srgb )?([^()]+)\)$/.exec(s)
  if (!m || (m[1] === 'color') !== (m[2] !== undefined)) return undefined
  const parts = m[3]!.split(/[\s,/]+/).filter(Boolean)
  if (parts.length < 3 || parts.length > 4) return undefined
  const srgb = m[2] !== undefined
  const [r, g, b] = parts.slice(0, 3).map((v) => (srgb ? part(v, 1) * 255 : part(v, 255)))
  const a = parts[3] === undefined ? 1 : part(parts[3], 1)
  const all = [r!, g!, b!, a]
  return all.every(Number.isFinite) ? { r: r!, g: g!, b: b!, a } : undefined
}

/** `#rrggbb` without the opacity. */
export const toHex = ({ r, g, b }: Rgba): string =>
  '#' +
  [r, g, b]
    .map((v) =>
      Math.min(255, Math.max(0, Math.round(v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')

/** Merges colors stacked from bottom to top into one. undefined if the bottom one is translucent or any color could not be read. */
export function flatten(layers: string[]): string | undefined {
  let base: Rgba | undefined
  for (const layer of layers) {
    const c = parseColor(layer)
    if (!c || (!base && c.a < 1)) return undefined
    const under: Rgba = base ?? c
    const mix = (from: number, to: number) => from + (to - from) * c.a
    base = { r: mix(under.r, c.r), g: mix(under.g, c.g), b: mix(under.b, c.b), a: 1 }
  }
  return base && toHex(base)
}
