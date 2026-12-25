import { movePane, nearestEdge, type DropEdge, type Layout } from './pane-layout.js'

const THRESHOLD = 5
/** 놓은 자리의 옆 탭. */
export type StripDrop = { tabId: string; after: boolean }
type Drop = { kind: 'pane'; id: string; edge: DropEdge } | { kind: 'strip'; at: StripDrop | undefined }
type Rect = { left: number; top: number; width: number; height: number }

type Options = {
  root: HTMLElement
  layout: Layout
  source: string
  onMove(target: string, edge: DropEdge): void
  onDetach(at: StripDrop | undefined): void
}

const inside = (x: number, y: number, r: Rect) =>
  x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height

const half = (r: Rect, zone: DropEdge): Rect => ({
  left: r.left + (zone === 'right' ? r.width / 2 : 0),
  top: r.top + (zone === 'bottom' ? r.height / 2 : 0),
  width: zone === 'left' || zone === 'right' ? r.width / 2 : r.width,
  height: zone === 'top' || zone === 'bottom' ? r.height / 2 : r.height,
})

function find(x: number, y: number, o: Options): { drop: Drop; rect: Rect; line?: true } | undefined {
  for (const el of o.root.querySelectorAll<HTMLElement>('[data-pane-id]')) {
    const id = el.dataset.paneId!
    const rect = el.getBoundingClientRect()
    // 확대한 동안 가려진 칸은 크기가 0이다.
    if (id === o.source || !rect.width || !inside(x, y, rect)) continue
    const edge = nearestEdge((x - rect.left) / rect.width, (y - rect.top) / rect.height)
    return movePane(o.layout, o.source, id, edge) === o.layout
      ? undefined
      : { drop: { kind: 'pane', id, edge }, rect: half(rect, edge) }
  }
  const strip = document.querySelector<HTMLElement>('.workspace-tabs')
  const bar = strip?.getBoundingClientRect()
  if (!strip || !bar || !inside(x, y, bar)) return undefined
  const tabs = [...strip.querySelectorAll<HTMLElement>('[data-tab]')]
  // 놓을 곳은 마우스 오른쪽에 처음 나오는 탭의 앞이고, 없으면 마지막 탭의 뒤다.
  const next = tabs.find((t) => {
    const r = t.getBoundingClientRect()
    return x < r.left + r.width / 2
  })
  const beside = next ?? tabs.at(-1)
  if (!beside) return undefined
  const box = beside.getBoundingClientRect()
  return {
    drop: { kind: 'strip', at: { tabId: beside.dataset.tab!, after: !next } },
    rect: { left: next ? box.left - 4 : box.right + 2, top: box.top, width: 2, height: box.height },
    line: true,
  }
}

/** 칸 머리를 누른 뒤 5px 넘게 움직이면 끌기를 시작한다. 돌려준 함수는 끌기를 그만둔다. */
export function dragPane(down: PointerEvent, o: Options): (() => void) | undefined {
  const from = down.target instanceof Element ? down.target : undefined
  const handle = from?.closest('.pane-lead, .pane-grip')
  // 손가락으로는 손잡이만 끈다. 제목 줄의 나머지는 그대로 누른다.
  if (down.button !== 0 || down.ctrlKey || !down.isPrimary || (down.pointerType === 'touch' && !handle))
    return undefined
  const pane = from?.closest<HTMLElement>('[data-pane-id]')
  if (!pane || !from?.closest('.pane-header') || from.closest('input,.pane-remove,.pane-images')) return undefined
  // 다른 칸에서 쓰던 자리를 빼앗지 않는다.
  if (handle) down.preventDefault()
  let overlay: HTMLElement | undefined
  let dragging = false
  let drop: Drop | undefined

  const move = (e: PointerEvent) => {
    if (e.pointerId !== down.pointerId) return
    if (!dragging) {
      if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < THRESHOLD) return
      dragging = true
      pane.dataset.dragSource = 'true'
      document.body.style.cursor = 'grabbing'
    }
    e.preventDefault()
    const found = find(e.clientX, e.clientY, o)
    drop = found?.drop
    if (!found) {
      overlay?.remove()
      overlay = undefined
      return
    }
    if (!overlay) {
      overlay = document.createElement('div')
      overlay.className = 'pane-drop'
      overlay.setAttribute('aria-hidden', 'true')
      ;(pane.closest('.kr') ?? document.body).append(overlay)
    }
    overlay.dataset.kind = found.line ? 'line' : 'area'
    if (found.drop.kind === 'pane') overlay.dataset.edge = found.drop.edge
    else delete overlay.dataset.edge
    for (const k of ['left', 'top', 'width', 'height'] as const) overlay.style[k] = `${found.rect[k]}px`
  }
  const stop = () => {
    window.removeEventListener('pointermove', move, true)
    window.removeEventListener('pointerup', up, true)
    window.removeEventListener('pointercancel', stop, true)
    window.removeEventListener('keydown', key, true)
    window.removeEventListener('blur', stop)
    if (!dragging) return
    dragging = false
    overlay?.remove()
    overlay = undefined
    delete pane.dataset.dragSource
    document.body.style.cursor = ''
  }
  const up = (e: PointerEvent) => {
    if (e.pointerId !== down.pointerId) return
    const dragged = dragging
    const at = drop
    stop()
    if (!dragged) return
    // 끌기를 마친 자리의 클릭이 제목 고치기를 열지 않게 한다.
    const swallow = (c: MouseEvent) => {
      c.preventDefault()
      c.stopPropagation()
    }
    window.addEventListener('click', swallow, { capture: true, once: true })
    setTimeout(() => window.removeEventListener('click', swallow, true))
    if (at?.kind === 'pane') o.onMove(at.id, at.edge)
    else if (at) o.onDetach(at.at)
  }
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !dragging) return
    e.preventDefault()
    e.stopImmediatePropagation()
    stop()
  }
  window.addEventListener('pointermove', move, true)
  window.addEventListener('pointerup', up, true)
  window.addEventListener('pointercancel', stop, true)
  window.addEventListener('keydown', key, true)
  window.addEventListener('blur', stop)
  return stop
}
