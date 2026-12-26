import type { Measured, MeasuredNode } from '@pitter/protocol'

/** An element without problems. Each test changes only the values it checks. */
export const node = (o: Partial<MeasuredNode> = {}): MeasuredNode => ({
  selector: '#a',
  shape: 'p.a',
  text: 'text',
  rect: { x: 0, y: 0, w: 100, h: 20 },
  kind: 'text',
  ...o,
})
/** Text on a white background. */
export const ink = (color: string, o: Partial<MeasuredNode> = {}) =>
  node({ color, grounds: ['rgb(255, 255, 255)'], fontPx: 16, weight: 400, ...o })
export const measured = (nodes: MeasuredNode[], o: Partial<Measured> = {}): Measured => ({
  url: 'http://localhost:5173/',
  size: { width: 1440, height: 900 },
  document: { width: 1440, client: 1440, wide: [] },
  nodes,
  focus: [],
  skipped: { frames: 0, canvas: 0, nodes: 0, focus: false },
  ...o,
})
