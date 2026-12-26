import { readFileSync } from 'node:fs'
import { SKIN_COLORS, SKINS } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { readPalette } from '../src/index.js'

test('reads all colors of the five skins from the DESIGN.md of Pitter', () => {
  const palette = readPalette(readFileSync(new URL('../../../DESIGN.md', import.meta.url), 'utf8'))
  const skins = SKINS.flatMap((s) => [...Object.values(SKIN_COLORS[s].dark), ...Object.values(SKIN_COLORS[s].light)])
  expect(skins.filter((c) => !palette.includes(c))).toEqual([])
  // Some status colors are not in the skin table.
  expect(palette).toContain('#7fd1a0')
  expect(new Set(palette).size).toBe(palette.length)
  expect(palette.every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true)
})

test('reads YAML colors in the front matter', () => {
  const doc = `---
name: Example
colors:
  primary: '#3182F6'
  canvas: "#fff"
  scrim: #00000080 # cover
  button:
    fill: '#abcdef'
type:
  size: '#123456'
---
# Example
`
  expect(readPalette(doc)).toEqual(['#3182f6', '#ffffff', '#000000'])
  expect(readPalette(doc.replaceAll('\n', '\r\n'))).toEqual(['#3182f6', '#ffffff', '#000000'])
})

test('does not read colors in descriptions or tokens that are not colors', () => {
  const doc = `# Example
- **color.accent**: \`#F07\` — replaced the old value \`#123456\`
- **issue.main**: \`#abcabc\`
- #123123 in the body
| Token | a | b |
|---|---|---|
| color.text | \`#111111\` | #222222 |
| other row | \`#333333\` | |
`
  expect(readPalette(doc)).toEqual(['#ff0077', '#111111', '#222222'])
})

test('stops when there are no colors instead of passing an empty palette', () => {
  expect(() => readPalette('# Design\n\nWe use blue.')).toThrow(/No colors found/)
})
