import type { RemoteEntry } from '@pitter/protocol'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import type { MenuItem } from '../chrome/tab-menu.js'
import { relativeTime } from '../git/CommitGraph.js'
import { useI18n } from '../i18n/index.js'
import { ArrowUpIcon, FileIcon, FolderIcon, RefreshIcon } from '../theme/icons.js'
import { useLongPress } from '../theme/long-press.js'
import { useFailureText } from './failure.js'
import {
  childOf,
  extended,
  isFolder,
  kept,
  modeText,
  NOTHING,
  only,
  shownEntries,
  sizeText,
  toggled,
  type Selection,
  type Side,
} from './listing.js'
import type { useFolder } from './use-folder.js'

type Props = {
  side: Side
  title: ReactNode
  label: string
  folder: ReturnType<typeof useFolder>
  /** 고른 것에 하는 일. 메뉴와 자판이 함께 쓴다. */
  actions(picked: RemoteEntry[]): MenuItem[]
  /** 머리의 단추들. */
  tools(picked: RemoteEntry[]): ReactNode
  onOpen(e: RemoteEntry): void
  onKey?(key: 'remove' | 'rename', picked: RemoteEntry[]): void
  onMenu(items: MenuItem[], x: number, y: number, keyboard: boolean): void
  onDrag(picked: RemoteEntry[] | undefined): void
  /** 여기에 놓을 수 있는 것을 끌고 있는지. */
  accepts(e: DragEvent): boolean
  /** into는 놓은 줄의 폴더 이름이다. 빈 곳에 놓으면 없다. */
  onDrop(e: DragEvent, into?: string): void
}

/** 한쪽 폴더. 자판만으로 옮겨 다니고 고를 수 있다. */
export function FolderSide(p: Props) {
  const { t } = useI18n()
  const id = useId()
  const failure = useFailureText()
  const { listing, error, loading, go, reload, retry } = p.folder
  const [hidden, setHidden] = useState(p.side === 'remote')
  const [picked, setPicked] = useState<{ path?: string | undefined; selection: Selection }>({ selection: NOTHING })
  const [over, setOver] = useState<string | true>()
  const [dragged, setDragged] = useState<string>()
  const list = useRef<HTMLDivElement>(null)
  const entries = useMemo(() => shownEntries(listing?.entries ?? [], hidden), [listing, hidden])
  const order = useMemo(() => entries.map((e) => e.name), [entries])
  // 폴더를 옮기면 고른 것을 비우고, 다시 읽으면 남은 것만 지킨다.
  const selection = useMemo(
    () => (picked.path === listing?.path ? kept(picked.selection, order) : NOTHING),
    [picked, listing?.path, order],
  )
  const select = (next: Selection) => setPicked({ path: listing?.path, selection: next })
  const chosen = entries.filter((e) => selection.names.has(e.name))
  const cursor = selection.cursor === undefined ? -1 : order.indexOf(selection.cursor)

  const open = (e: RemoteEntry) => (isFolder(e) && listing ? void go(childOf(listing.path, e.name)) : p.onOpen(e))
  const menuAt = (x: number, y: number, keyboard: boolean, name?: string) => {
    let target = chosen
    if (name !== undefined && !selection.names.has(name)) {
      select(only(name))
      target = entries.filter((e) => e.name === name)
    }
    const items = p.actions(target)
    if (items.length) p.onMenu(items, x, y, keyboard)
  }
  const move = (to: number, extend: boolean) => {
    const name = order[Math.max(0, Math.min(order.length - 1, to))]
    if (name !== undefined) select(extend ? extended(selection, order, name) : only(name))
  }
  const page = () => Math.max(1, Math.floor((list.current?.clientHeight ?? 280) / ROW) - 1)
  const keys: Record<string, (e: KeyboardEvent) => void> = {
    ArrowDown: (e) => move(cursor + 1, e.shiftKey),
    ArrowUp: (e) => move(cursor < 0 ? 0 : cursor - 1, e.shiftKey),
    PageDown: (e) => move(cursor + page(), e.shiftKey),
    PageUp: (e) => move(cursor - page(), e.shiftKey),
    Home: (e) => move(0, e.shiftKey),
    End: (e) => move(order.length - 1, e.shiftKey),
    Enter: () => entries[cursor] && open(entries[cursor]),
    Backspace: () => listing?.parent && void go(listing.parent),
    Delete: () => chosen.length && p.onKey?.('remove', chosen),
    F2: () => chosen.length === 1 && p.onKey?.('rename', chosen),
    Escape: () => select(NOTHING),
    ContextMenu: () => openMenu(),
    F10: (e) => e.shiftKey && openMenu(),
  }
  const openMenu = () => {
    const box = (list.current?.querySelector(`[data-row="${cursor}"]`) ?? list.current)?.getBoundingClientRect()
    if (box) menuAt(box.left + 24, box.bottom, true)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const all = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a'
    if (!all && (e.metaKey || e.ctrlKey || e.altKey || !keys[e.key])) return
    e.preventDefault()
    e.stopPropagation()
    if (all) select({ ...selection, names: new Set(order) })
    else keys[e.key]!(e)
  }
  const onRowClick = (e: MouseEvent, name: string) =>
    select(
      e.shiftKey ? extended(selection, order, name) : e.metaKey || e.ctrlKey ? toggled(selection, name) : only(name),
    )
  const dropOn = (into?: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!p.accepts(e)) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'copy'
      setOver(into ?? true)
    },
    onDrop: (e: DragEvent) => {
      if (!p.accepts(e)) return
      e.preventDefault()
      e.stopPropagation()
      setOver(undefined)
      p.onDrop(e, into)
    },
  })

  return (
    <section className="rf-side" data-side={p.side} aria-label={p.label}>
      <header className="rf-head">
        <div className="rf-title">{p.title}</div>
        {p.tools(chosen)}
      </header>
      <div className="rf-path">
        <button
          className="rf-icon"
          disabled={!listing?.parent}
          aria-label={t('rf.up')}
          title={t('rf.up')}
          onClick={() => void go(listing?.parent)}
        >
          <ArrowUpIcon size={14} />
        </button>
        <PathField key={listing?.path ?? ''} path={listing?.path ?? ''} label={t('rf.path')} onGo={(x) => void go(x)} />
        <button className="rf-icon" aria-label={t('rf.reload')} title={t('rf.reload')} onClick={() => void reload()}>
          <RefreshIcon size={14} />
        </button>
        <label className="rf-hidden">
          <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
          {t('rf.hidden')}
        </label>
      </div>
      {error !== undefined && (
        <div role="alert" className="rf-error">
          <span>{failure(error)}</span>
          <button onClick={() => void retry()}>{t('rf.again')}</button>
        </div>
      )}
      <div
        ref={list}
        className="rf-list"
        role="listbox"
        aria-multiselectable
        aria-label={p.label}
        aria-busy={loading}
        aria-activedescendant={cursor >= 0 ? `${id}-${cursor}` : undefined}
        tabIndex={0}
        data-over={over === true || undefined}
        onKeyDown={onKeyDown}
        onClick={(e) => isBlank(e) && select(NOTHING)}
        onContextMenu={(e) => {
          if (!isBlank(e)) return
          e.preventDefault()
          menuAt(e.clientX, e.clientY, false)
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(undefined)}
        {...dropOn()}
      >
        <Rows
          key={listing?.path}
          count={entries.length}
          cursor={cursor}
          list={list}
          dragging={dragged ? order.indexOf(dragged) : -1}
        >
          {(i) => {
            const e = entries[i]!
            return (
              <Row
                key={e.name}
                id={`${id}-${i}`}
                at={i}
                of={entries.length}
                entry={e}
                selected={selection.names.has(e.name)}
                current={i === cursor}
                over={over === e.name}
                onClick={(ev) => onRowClick(ev, e.name)}
                onOpen={() => open(e)}
                onMenu={(x, y) => menuAt(x, y, false, e.name)}
                onDragStart={() => {
                  setDragged(e.name)
                  if (!selection.names.has(e.name)) select(only(e.name))
                  p.onDrag(selection.names.has(e.name) ? chosen : [e])
                }}
                onDragEnd={() => {
                  setDragged(undefined)
                  p.onDrag(undefined)
                  setOver(undefined)
                }}
                drop={isFolder(e) ? dropOn(e.name) : {}}
              />
            )
          }}
        </Rows>
        {!entries.length && (
          <div className="rf-empty">
            {loading ? t('rf.loading') : listing && t(listing.entries.length ? 'rf.onlyHidden' : 'rf.empty')}
          </div>
        )}
      </div>
    </section>
  )
}

/** 줄이 아닌 빈 곳인가. */
const isBlank = (e: MouseEvent) => !(e.target as Element).closest('.rf-row')

/** files.css의 줄 높이와 같다. */
const ROW = 28
const EDGE = 4

/** 보이는 줄만 그린다. 커서가 있는 줄과 끌고 있는 줄은 화면 밖으로 나가도 남긴다. */
function Rows(p: {
  count: number
  cursor: number
  dragging: number
  list: RefObject<HTMLDivElement | null>
  children(index: number): ReactNode
}) {
  'use no memo'
  const { count, cursor, dragging } = p
  // 가상 목록의 가변 인스턴스는 이 컴포넌트 안에서만 읽고 React Compiler의 메모이제이션을 끈다.
  // oxlint-disable-next-line react/incompatible-library
  const virtual = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count,
    getScrollElement: () => p.list.current,
    estimateSize: () => ROW,
    overscan: 8,
    paddingStart: EDGE,
    paddingEnd: EDGE,
    scrollPaddingStart: EDGE,
    scrollPaddingEnd: EDGE,
    rangeExtractor: (range) =>
      [...new Set([...defaultRangeExtractor(range), cursor, dragging])]
        .filter((i) => i >= 0 && i < count)
        .sort((a, b) => a - b),
  })
  useEffect(() => {
    if (cursor >= 0) virtual.scrollToIndex(cursor)
  }, [cursor, virtual])
  return (
    <div role="presentation" style={{ position: 'relative', height: virtual.getTotalSize() }}>
      {virtual.getVirtualItems().map(({ index, start }) => (
        <div key={index} role="presentation" style={{ position: 'absolute', top: start, left: 0, right: 0 }}>
          {p.children(index)}
        </div>
      ))}
    </div>
  )
}

/** 지금 폴더. 적고 Enter를 누르면 그 폴더로 간다. */
function PathField({ path, label, onGo }: { path: string; label: string; onGo(path: string): void }) {
  const [typed, setTyped] = useState(path)
  return (
    <input
      className="mono rf-input"
      aria-label={label}
      value={typed}
      autoCapitalize="off"
      autoCorrect="off"
      autoComplete="off"
      spellCheck={false}
      onChange={(e) => setTyped(e.target.value)}
      onBlur={() => setTyped(path)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter' && typed.trim()) onGo(typed.trim())
        if (e.key === 'Escape') {
          e.stopPropagation()
          setTyped(path)
        }
      }}
    />
  )
}

function Row(p: {
  id: string
  at: number
  of: number
  entry: RemoteEntry
  selected: boolean
  current: boolean
  over: boolean
  onClick(e: MouseEvent): void
  onOpen(): void
  onMenu(x: number, y: number): void
  onDragStart(): void
  onDragEnd(): void
  drop: { onDragOver?(e: DragEvent): void; onDrop?(e: DragEvent): void }
}) {
  const { t } = useI18n()
  const { entry: e } = p
  const folder = isFolder(e)
  const press = useLongPress((x, y) => p.onMenu(x, y))
  const about =
    e.kind === 'link' ? t(e.target ? 'rf.link' : 'rf.brokenLink') : e.kind === 'other' ? t('rf.special') : undefined
  return (
    <div
      {...press}
      id={p.id}
      data-row={p.at}
      data-name={e.name}
      className="rf-row"
      role="option"
      aria-selected={p.selected}
      aria-posinset={p.at + 1}
      aria-setsize={p.of}
      data-current={p.current || undefined}
      data-over={p.over || undefined}
      draggable
      onClick={p.onClick}
      onDoubleClick={p.onOpen}
      onDragStart={(ev) => {
        // Firefox는 값이 있어야 끌기를 시작한다.
        ev.dataTransfer.setData(DRAG, e.name)
        ev.dataTransfer.effectAllowed = 'copy'
        p.onDragStart()
      }}
      onDragEnd={p.onDragEnd}
      {...p.drop}
    >
      <span className="rf-kind" data-folder={folder || undefined}>
        {folder ? <FolderIcon size={14} /> : <FileIcon size={14} />}
      </span>
      <span className="rf-name" title={e.name}>
        {e.name}
      </span>
      {about && <span className="rf-about">{about}</span>}
      <span className="rf-size">{folder || e.kind !== 'file' ? '' : sizeText(e.size)}</span>
      <span className="rf-when">{relativeTime(t, e.modifiedAt)}</span>
      <span className="rf-mode mono">{e.mode === undefined ? '' : modeText(e.mode)}</span>
    </div>
  )
}

const DRAG = 'application/x-pitter-files'
