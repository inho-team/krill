import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react'
import { browserTabId, usePitter, type PitterStore, type Tab } from '../api/store.js'
import { dragDivider } from '../terminal/divider-drag.js'
import { locate, replaceNode, type Box, type Divider, type DropEdge } from '../terminal/pane-layout.js'
import { roomOfDrag, setDraggedTab, useDraggedTab } from './tab-drag.js'
import { dropZone, isShown, splitGroup, joinGroup, type TabGroups } from './tab-groups.js'
import './tab-area.css'

/** Which corners of the window the tab row touches. Only that row gets the window button space and the drawer button. */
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
 * The center's tab rows and tab content. Splitting groups keeps the tabs' parent and changes only positions,
 * so moving does not recreate terminals and web pages.
 */
export function TabArea(p: {
  store: PitterStore
  /** A tab row. Without group, all tabs show in one row, unsplit. If not given, there is no row. */
  strip: ((group: string | undefined, edge: StripEdge) => ReactNode) | undefined
  /** Another screen is standing in for the tab content. */
  covered: boolean
  /** A tab floating over other tabs, and the tab to show behind it. */
  float?: { id: string; behind: string | undefined; header: ReactNode } | undefined
  /** The screen to show instead of the tab content. */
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

  // The position changes even if the size does not. Makes separately drawn things such as web pages measure their new place.
  useLayoutEffect(() => {
    window.dispatchEvent(new Event('resize'))
  }, [groups.layout, groups.of, split])

  // The app reports presses on a web page. Moves focus to the group that holds that page.
  useEffect(
    () =>
      window.pitter?.browser?.onFocus?.((pageId, spaceId) => {
        const { groups: g } = store.get()
        const group = g.of[spaceId ? `space-${spaceId}` : browserTabId(pageId)]
        if (group) store.focusGroup(group)
      }),
    [store],
  )
  // The layout is rebuilt whenever tabs change, so the current divider is found by position (key), not by node.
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
            // Detaches the web page under a floating tab.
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
        // Captures the pointer so the drag does not break when passing over a web page.
        e.currentTarget.setPointerCapture(e.pointerId)
        onStart()
      }}
    />
  )
}

/** The body of a group receiving a dragged tab. Places where dropping would do nothing are not marked. */
function DropArea(p: { store: PitterStore; groups: TabGroups; tab: string; group: string; box: Box }) {
  const { store, groups, group } = p
  const room = roomOfDrag(p.tab)
  const opened = store.get().tabs.find((t) => t.kind === 'room' && t.roomId === room)?.id
  /** The dragged tab. Undefined for a channel that is not open yet. */
  const tab = room === undefined ? p.tab : opened
  const [zone, setZone] = useState<DropEdge | 'center'>()
  const zoneAt = (e: DragEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    // Keeps a slightly missed press on a tab from splitting the screen (18px, same as Orca).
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
