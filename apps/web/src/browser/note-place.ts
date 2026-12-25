import type { PickedBox } from '@pitter/protocol'

type Size = { width: number; height: number }
/** 카드와 요소, 카드와 칸 가장자리 사이. */
const GAP = 10
const EDGE = 12

/** 그림을 칸 가운데에 비율대로 놓은 자리. 흉내 낸 화면은 칸보다 좁다. */
export function contain(image: Size, area: Size): PickedBox {
  if (!image.width || !image.height) return { x: 0, y: 0, ...area }
  const k = Math.min(area.width / image.width, area.height / image.height)
  const [width, height] = [image.width * k, image.height * k]
  return { x: (area.width - width) / 2, y: (area.height - height) / 2, width, height }
}

/** 카드의 자리. 아래, 위, 오른쪽, 왼쪽 차례로 들어가는 곳을 쓰고, 없으면 위아래 중 넓은 쪽에 두고 칸 안으로 민다. */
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
