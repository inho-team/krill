import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react'
import { browserTabId, usePitter, type PitterStore, type Tab } from '../api/store.js'
import { dragDivider } from '../terminal/divider-drag.js'
import { locate, replaceNode, type Box, type Divider, type DropEdge } from '../terminal/pane-layout.js'
import { roomOfDrag, setDraggedTab, useDraggedTab } from './tab-drag.js'
import { dropZone, isShown, splitGroup, joinGroup, type TabGroups } from './tab-groups.js'
import './tab-area.css'

/** 탭 줄이 창의 어느 모서리에 닿는지. 창 단추 자리와 서랍 단추를 그 줄에만 둔다. */
export type StripEdge = { left: boolean; right: boolean }

const WHOLE: Box = { x: 0, y: 0, w: 1, h: 1 }
const end = (n: number) => n > 0.999999
const place = ({ x, y, w, h }: Box) =>
  ({
    '--x': `${x * 100}%`,
    '--y': `${y * 100}%`,
    '--right': `${(1 - x - w) * 100}%`,
    '--bottom': `${(1 - y - h) * 100}%`,
  }) as CSSProperties

/**
 * 가운데의 탭 줄과 탭 내용. 그룹을 나눠도 탭의 부모는 그대로 두고 자리만 바꾼다.
 * 그래서 옮겨도 터미널과 웹 페이지가 다시 만들어지지 않는다.
 */
export function TabArea(p: {
  store: PitterStore
  /** 탭 줄. group이 없으면 나누지 않고 모든 탭을 한 줄에 보인다. 주지 않으면 줄이 없다. */
  strip: ((group: string | undefined, edge: StripEdge) => ReactNode) | undefined
  /** 다른 화면이 탭 내용을 대신하고 있다. */
  covered: boolean
  /** 다른 탭 위에 띄워 보이는 탭과, 그 뒤에 보일 탭. */
  float?: { id: string; behind: string | undefined; header: ReactNode } | undefined
  /** 탭 내용 대신 보일 화면. */
  children: ReactNode
  renderPanel(tab: Tab, visible: boolean, focused: boolean): ReactNode
}) {
  const { store, covered, float } = p
  const tabs = usePitter(store, (s) => s.tabs)
  const activeTabId = usePitter(store, (s) => s.activeTabId)
  const groups = usePitter(store, (s) => s.groups)
  const dragging = useDraggedTab()
  const root = useRef<HTMLDivElement>(null)
  const stop = useRef<() => void>(undefined)
  useEffect(() => () => stop.current?.(), [])
  const { panes, dividers } = locate(groups.layout)
  const split = panes.size > 1 && !covered
  const boxOf = (group: string | undefined) => (split && panes.get(group ?? '')) || WHOLE

  // 크기가 같아도 자리가 바뀐다. 웹 페이지처럼 따로 그리는 것이 새 자리를 재게 한다.
  useLayoutEffect(() => {
    window.dispatchEvent(new Event('resize'))
  }, [groups.layout, groups.of, split])

  // 웹 페이지를 누른 것은 앱이 알려 준다. 그 페이지가 있는 그룹으로 초점을 옮긴다.
  useEffect(
    () =>
      window.pitter?.browser?.onFocus?.((pageId, spaceId) => {
        const { groups: g } = store.get()
        const group = g.of[spaceId ? `space-${spaceId}` : browserTabId(pageId)]
        if (group) store.focusGroup(group)
      }),
    [store],
  )
  // 탭이 바뀔 때마다 배치를 새로 만들므로 마디가 아니라 자리(key)로 지금의 선을 찾는다.
  const resize = (key: string, ratio: number) => {
    const { layout } = store.get().groups
    const now = locate(layout).dividers.find((d) => d.key === key)
    if (now) store.resizeGroups(replaceNode(layout, now.node, { ...now.node, ratio }))
  }
  return (
    <div className="tab-area" ref={root} hidden={!p.strip} data-split={split || undefined}>
      {(split ? [...panes.keys()] : [undefined]).map((group) => {
        const box = boxOf(group)
        return (
          <div
            key={group ?? groups.focused}
            className="tab-area-strip"
            data-tab-group={group}
            data-focused={!group || group === groups.focused}
            style={place(box)}
            onPointerDownCapture={() => group && store.focusGroup(group)}
          >
            {p.strip?.(group, { left: box.x === 0 && box.y === 0, right: end(box.x + box.w) && box.y === 0 })}
          </div>
        )
      })}
      <div className="tab-area-rest">{p.children}</div>
      {tabs.map((tab) => {
        const group = groups.of[tab.id]
        const visible = !covered && isShown(groups, activeTabId, tab.id)
        const behind = !covered && float?.behind === tab.id && !visible
        const focus = () => split && visible && group && store.focusGroup(group)
        return (
          <div
            key={tab.id}
            data-tab-panel={tab.id}
            inert={behind}
            className={float?.id === tab.id ? 'float-panel' : 'tab-area-panel'}
            // 띄운 탭 아래의 웹 페이지를 뗀다.
            data-covers={float?.id === tab.id && visible ? '' : undefined}
            style={{ ...place(boxOf(group)), display: visible || behind ? 'flex' : 'none' }}
            onPointerDownCapture={focus}
            onFocusCapture={focus}
          >
            {float?.id === tab.id && float.header}
            {p.renderPanel(tab, visible, visible && tab.id === activeTabId)}
          </div>
        )
      })}
      {split &&
        dividers.map((d) => (
          <GroupDivider
            key={d.key}
            d={d}
            onReset={() => resize(d.key, 0.5)}
            onStart={() => {
              stop.current?.()
              stop.current = dragDivider(
                () => root.current?.getBoundingClientRect(),
                d,
                (ratio) => resize(d.key, ratio),
              )
            }}
          />
        ))}
      {dragging &&
        !covered &&
        [...panes].map(([group, box]) => (
          <DropArea key={group} store={store} groups={groups} tab={dragging} group={group} box={box} />
        ))}
    </div>
  )
}

function GroupDivider({ d, onStart, onReset }: { d: Divider; onStart(): void; onReset(): void }) {
  const { x, y, w, h } = d.box
  const side = d.node.direction === 'right'
  const at = side ? { ...d.box, x: x + w * d.node.ratio, w: 0 } : { ...d.box, y: y + h * d.node.ratio, h: 0 }
  return (
    <div
      role="separator"
      aria-orientation={side ? 'vertical' : 'horizontal'}
      className="tab-area-divider"
      style={place(at)}
      onDoubleClick={onReset}
      onPointerDown={(e) => {
        e.preventDefault()
        // 웹 페이지 위로 지나가도 끌기가 끊기지 않게 잡아 둔다.
        e.currentTarget.setPointerCapture(e.pointerId)
        onStart()
      }}
    />
  )
}

/** 끌고 있는 탭을 받는 그룹의 본문. 놓으면 될 일이 없는 자리는 표시하지 않는다. */
function DropArea(p: { store: PitterStore; groups: TabGroups; tab: string; group: string; box: Box }) {
  const { store, groups, group } = p
  const room = roomOfDrag(p.tab)
  const opened = store.get().tabs.find((t) => t.kind === 'room' && t.roomId === room)?.id
  /** The dragged tab. Undefined for a channel that is not open yet. */
  const tab = room === undefined ? p.tab : opened
  const [zone, setZone] = useState<DropEdge | 'center'>()
  const zoneAt = (e: DragEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    // 탭을 조금 빗나가게 눌렀다 떼도 화면이 나뉘지 않게 한다(Orca와 같은 18px).
    if (tab && groups.of[tab] === group && e.clientY - r.top < 18) return
    const next = dropZone((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height)
    const ids = store.get().tabs.map((t) => t.id)
    // An unopened channel opens wherever it drops. Dropping an open one on its own group's center shows it.
    if (tab === undefined || (room !== undefined && next === 'center')) return next
    const after = next === 'center' ? joinGroup(groups, ids, tab, group) : splitGroup(groups, ids, tab, group, next, '')
    return after === groups ? undefined : next
  }
  return (
    <div
      className="tab-area-drop"
      data-covers=""
      style={place(p.box)}
      onDragOver={(e) => {
        const next = zoneAt(e)
        if (next) e.preventDefault()
        if (next !== zone) setZone(next)
      }}
      onDragLeave={() => setZone(undefined)}
      onDrop={(e) => {
        const next = zoneAt(e)
        if (!next) return
        e.preventDefault()
        setDraggedTab(undefined)
        if (room !== undefined) store.placeRoom(room, group, next)
        else if (tab === undefined) return
        else if (next === 'center') store.joinTab(tab, group)
        else store.splitTab(tab, next, group)
      }}
    >
      {zone && <div aria-hidden data-zone={zone} />}
    </div>
  )
}
