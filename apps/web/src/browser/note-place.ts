import type { PickedBox } from '@pitter/protocol'

type Size = { width: number; height: number }
/** The gap between the card and the element, and between the card and the pane edges. */
const GAP = 10
const EDGE = 12

/** Where the image sits, centered in the pane at its ratio. An emulated screen is narrower than the pane. */
export function contain(image: Size, area: Size): PickedBox {
  if (!image.width || !image.height) return { x: 0, y: 0, ...area }
  const k = Math.min(area.width / image.width, area.height / image.height)
  const [width, height] = [image.width * k, image.height * k]
  return { x: (area.width - width) / 2, y: (area.height - height) / 2, width, height }
}

/** The card's position. Uses the first place that fits among below, above, right and left; otherwise the roomier of above and below, pushed inside the pane. */
export function placeCard(target: PickedBox, card: Size, area: Size): { left: number; top: number } {
  const room = {
    bottom: area.height - target.y - target.height,
    top: target.y,
    right: area.width - target.x - target.width,
    left: target.x,
  }
  const need = { bottom: card.height, top: card.height, right: card.width, left: card.width }
  const side =
    (['bottom', 'top', 'right', 'left'] as const).find((s) => room[s] >= need[s] + GAP + EDGE) ??
    (room.bottom >= room.top ? 'bottom' : 'top')
  const middle = { x: target.x + target.width / 2, y: target.y + target.height / 2 }
  const at = {
    bottom: { left: middle.x - card.width / 2, top: target.y + target.height + GAP },
    top: { left: middle.x - card.width / 2, top: target.y - card.height - GAP },
    right: { left: target.x + target.width + GAP, top: middle.y - card.height / 2 },
    left: { left: target.x - card.width - GAP, top: middle.y - card.height / 2 },
  }[side]
  const within = (v: number, size: number, all: number) => Math.max(EDGE, Math.min(v, all - size - EDGE))
  return { left: within(at.left, card.width, area.width), top: within(at.top, card.height, area.height) }
}
