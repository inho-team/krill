import { useNoteHistory } from './use-note-history.js'
import { ImageNotesPanel, type Edit } from './ImageNotesPanel.js'
import { useImageZoom } from './use-image-zoom.js'
import { ImageNavigation, ImageExport } from './ImageTools.js'
import type { Gallery } from './image-gallery.js'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import { badgePoint, drawNotes, markFromDrag, moveMark, notesText, type Note, type Mark } from './image-notes.js'
import './image-viewer.css'

type Point = { x: number; y: number }
type Props = {
  gallery: Gallery
  offset: number
  onClose(): void
  onSave(blob: Blob, notes: string, name: string): string | undefined
}

export function ImageViewer({ gallery, offset, onClose, onSave }: Props) {
  const [index, setIndex] = useState(gallery.index)
  const { name, src } = gallery.images[index]!
  const count = gallery.images.length
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const photo = useRef<HTMLImageElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [space, setSpace] = useState({ width: 0, height: 0 })
  const [dock, setDock] = useState<{ space: typeof space; top: number }>()
  const [annotating, setAnnotating] = useState(false)
  const [visible, setVisible] = useState(true)
  const { notes, setNotes, canUndo, restore: restoreNotes, reset: resetHistory } = useNoteHistory()
  const [edit, setEdit] = useState<Edit>()
  const [pending, setPending] = useState<{ mark: Mark; index: number }>()
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [saving, setSaving] = useState(false)
  const drag = useRef<{ id: number; start: Point; index?: number; mark?: Mark } | undefined>(undefined)
  const pan = useRef<{ id: number; x: number; y: number; start: Point; moved: boolean } | undefined>(undefined)
  const outside = useRef<Point | undefined>(undefined)
  const locked = useRef(false)
  const active = useRef(true)
  const target = useRef(onSave)
  useLayoutEffect(() => {
    target.current = onSave
  }, [onSave])
  const panel = annotating && visible
  const tooLarge = size.width * size.height > 33000000
  const fit = Math.min(1, space.width / (size.width || 1), space.height / (size.height || 1))
  const { zoom, change: zoomBy, reset: resetZoom } = useImageZoom(stage, photo, fit)
  const width = size.width * fit * zoom,
    height = size.height * fit * zoom
  const inset = Math.max(0, (space.height - height) / 2)
  const numbered = (items: Note[]) => items.map((n, i) => ({ ...n, number: offset + i + 1 }))
  useLayoutEffect(() => {
    const d = dialog.current!
    active.current = true
    const origin = document.activeElement
    d.showModal()
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSpace({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(stage.current!)
    return () => {
      active.current = false
      observer.disconnect()
      d.close()
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus()
    }
  }, [])
  useEffect(() => {
    if (edit?.index !== undefined && panel) editor.current?.focus()
  }, [edit?.index, panel])
  const cancelEdit = () => {
    setEdit(undefined)
    setConfirm(false)
    setError('')
  }
  const restore = (redo = false) => {
    if (!restoreNotes(redo)) return
    cancelEdit()
    setVisible(true)
  }
  const saveEdit = () => {
    if (!edit?.text.trim()) return
    const next = notes.slice()
    next[edit.index] = { mark: edit.mark, text: edit.text.trim(), number: offset + edit.index + 1 }
    setNotes(next)
    cancelEdit()
    stage.current?.focus({ preventScroll: true })
  }
  const finish = async () => {
    if (locked.current) return
    if (edit) {
      if (
        edit.text.trim() &&
        (edit.text !== notes[edit.index]?.text || JSON.stringify(edit.mark) !== JSON.stringify(notes[edit.index]?.mark))
      ) {
        setVisible(true)
        setConfirm(true)
        return
      }
      cancelEdit()
    }
    if (!notes.length) {
      onClose()
      return
    }
    if (!photo.current) return
    locked.current = true
    setSaving(true)
    setError('')
    try {
      const blob = await drawNotes(photo.current, size, notes)
      if (!active.current) return
      const failed = target.current(blob, notesText(name, notes), name)
      if (failed) setError(failed)
      else onClose()
    } catch {
      setError(t('notes.failed'))
    } finally {
      locked.current = false
      if (active.current) setSaving(false)
    }
  }
  const blocked = !!(notes.length || edit || pending || saving)
  const step = (delta: number) => {
    if (blocked || drag.current || pan.current || index + delta < 0 || index + delta >= count) return
    // Moving to an image with the same address does not rerun the earlier note or inherit its zoom level.
    resetHistory()
    setError('')
    setSize({ width: 0, height: 0 })
    resetZoom()
    setIndex(index + delta)
  }
  const point = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }
  const beginPan = (e: PointerEvent<HTMLDivElement>) => {
    const scroller = stage.current
    if (!scroller) return
    e.currentTarget.setPointerCapture(e.pointerId)
    pan.current = {
      id: e.pointerId,
      start: { x: e.clientX, y: e.clientY },
      moved: e.altKey,
      x: e.clientX + scroller.scrollLeft,
      y: e.clientY + scroller.scrollTop,
    }
  }
  const start = (e: PointerEvent<HTMLDivElement>) => {
    if (saving || e.button !== 0 || drag.current || !e.isPrimary) return
    if (!annotating || e.altKey) {
      beginPan(e)
      return
    }
    const hit = (e.target as Element).closest<HTMLElement>('[data-mark]')
    const index = hit ? Number(hit.dataset.mark) : notes.length
    if (edit && (!hit || edit.index !== index) && edit.text.trim()) {
      setConfirm(true)
      setVisible(true)
      return
    }
    if (edit && !hit && !edit.text.trim()) cancelEdit()
    e.currentTarget.setPointerCapture(e.pointerId)
    const mark = hit ? (edit?.index === index ? edit.mark : notes[index]?.mark) : undefined
    drag.current = { id: e.pointerId, start: point(e), ...(mark ? { index, mark } : {}) }
  }
  const change = (e: PointerEvent<HTMLDivElement>, end = false) => {
    const move = pan.current
    if (move && move.id === e.pointerId) {
      if (Math.hypot(e.clientX - move.start.x, e.clientY - move.start.y) >= 4) move.moved = true
      if (move.moved && e.pointerType !== 'touch') stage.current?.scrollTo(move.x - e.clientX, move.y - e.clientY)
      if (end) {
        pan.current = undefined
        if (!move.moved) zoomBy(null, move.start)
      }
      return
    }
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const at = point(e)
    const mark = d.mark ? moveMark(d.mark, at.x - d.start.x, at.y - d.start.y) : markFromDrag(d.start, at)
    if (!end) {
      setPending({ mark, index: d.index ?? notes.length })
      return
    }
    drag.current = undefined
    setPending(undefined)
    setVisible(true)
    setConfirm(false)
    const index = d.index ?? notes.length
    setEdit({ index, mark, text: edit?.index === index ? edit.text : (notes[index]?.text ?? '') })
  }
  const remove = (index: number) => {
    setNotes(numbered(notes.filter((_, i) => i !== index)))
    if (edit?.index === index) cancelEdit()
    else if (edit && edit.index > index) setEdit({ ...edit, index: edit.index - 1 })
  }
  const select = (index: number) => {
    if (edit && edit.index !== index && edit.text.trim()) {
      setVisible(true)
      setConfirm(true)
      return
    }
    if (edit?.index === index) {
      editor.current?.focus()
      return
    }
    const n = notes[index]!
    setVisible(true)
    setEdit({ index, text: n.text, mark: n.mark })
  }
  const marks = notes.map((n) => n.mark)
  if (edit) marks[edit.index] = edit.mark
  if (pending) marks[pending.index] = pending.mark
  const copy = async () => {
    try {
      if (notes.length) await navigator.clipboard.writeText(notesText(name, notes, true))
      else if (photo.current)
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': drawNotes(photo.current, size, []) })])
      setError('')
    } catch {
      setError(t('notes.copyFailed'))
    }
  }
  const navigate = (e: React.KeyboardEvent) => {
    if (e.key.startsWith('Arrow') && zoom !== 1) {
      e.preventDefault()
      const step = e.shiftKey ? 300 : 60
      stage.current?.scrollBy(
        e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
        e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0,
      )
    } else if (count > 1 && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault()
      step(e.key === 'ArrowLeft' ? -1 : 1)
    }
  }
  const toggleNotes = (e: React.KeyboardEvent) => {
    if (!e.shiftKey && e.key.toLowerCase() === 'c' && width && !tooLarge) {
      e.preventDefault()
      setAnnotating(true)
      setVisible(true)
      stage.current?.focus()
    }
    if (e.shiftKey && e.key.toLowerCase() === 'c' && annotating) {
      e.preventDefault()
      setVisible(!visible)
    }
  }
  const tools = () => (
    <div
      className="media-tools"
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') setDock({ space, top: e.currentTarget.offsetTop })
      }}
      onPointerLeave={() => setDock(undefined)}
      style={{ top: dock?.space === space ? dock.top : 'calc(100% + 15px - ' + inset + 'px)' }}
    >
      <ImageNavigation
        count={count}
        index={index}
        blocked={blocked}
        step={step}
        zoom={zoom}
        fit={fit}
        toggleZoom={() => zoomBy(null)}
      />
      <button
        type="button"
        disabled={!width || tooLarge || saving}
        title={tooLarge ? t('notes.large') : undefined}
        aria-pressed={annotating}
        onClick={() => {
          if (!annotating) {
            setAnnotating(true)
            setVisible(true)
          } else if (!visible) setVisible(true)
          else void finish()
        }}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M3 21V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H7Z" />
        </svg>
        {t(!annotating ? 'notes.annotate' : visible ? 'notes.done' : 'notes.show')}
        {panel && <kbd aria-hidden="true">Esc</kbd>}
      </button>
      <ImageExport name={name} src={src} disabled={!width || tooLarge} annotated={!!notes.length} copy={copy} />
    </div>
  )
  return createPortal(
    <dialog
      className="media-viewer"
      ref={dialog}
      aria-label={name}
      onDragOver={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onCancel={(e) => {
        e.preventDefault()
        if (edit) {
          if (edit.text.trim() && !confirm) {
            setVisible(true)
            setConfirm(true)
          } else if (!confirm) cancelEdit()
          else setConfirm(false)
        } else void finish()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing || e.keyCode === 229) {
          if (e.key === 'Escape') e.preventDefault()
          return
        }
        if (e.target === editor.current || saving) return
        if (annotating && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault()
          if (!edit) restore(e.shiftKey)
          return
        }
        if (!e.altKey && ['+', '=', '-', '0'].includes(e.key)) {
          e.preventDefault()
          if (e.key === '0') resetZoom()
          else zoomBy(e.key === '-' ? 0.8 : 1.25)
          return
        }
        if (e.metaKey || e.ctrlKey || e.altKey) return
        navigate(e)
        toggleNotes(e)
      }}
    >
      <header>
        <span>{name}</span>
        <button
          type="button"
          aria-label={t(notes.length ? 'notes.finish' : 'notes.close')}
          disabled={saving}
          onClick={() => void finish()}
        >
          <CloseIcon size={16} />
        </button>
      </header>
      <div className="media-layout" data-panel={panel || undefined}>
        <div
          className="media-stage"
          onPointerDown={(e) => {
            outside.current =
              e.target === e.currentTarget && e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY } : undefined
          }}
          onPointerUp={(e) => {
            const start = outside.current
            outside.current = undefined
            if (
              start &&
              e.target === e.currentTarget &&
              width &&
              !annotating &&
              Math.hypot(start.x - e.clientX, start.y - e.clientY) < 4
            )
              void finish()
          }}
          ref={stage}
          tabIndex={0}
          aria-label={name}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget || !annotating || saving || edit || e.key !== 'Enter' || !width) return
            e.preventDefault()
            const a = e.currentTarget.getBoundingClientRect(),
              b = photo.current!.getBoundingClientRect()
            setEdit({
              index: notes.length,
              text: '',
              mark: { kind: 'pin', x: (a.x + a.width / 2 - b.x) / b.width, y: (a.y + a.height / 2 - b.y) / b.height },
            })
            setVisible(true)
          }}
        >
          <div
            className="media-image"
            data-draw={annotating || undefined}
            style={{ width, height, ...(!annotating ? { cursor: zoom === 1 ? 'zoom-in' : 'zoom-out' } : {}) }}
            onPointerDown={start}
            onPointerMove={(e) => change(e)}
            onPointerUp={(e) => change(e, true)}
            onLostPointerCapture={() => {
              pan.current = undefined
              drag.current = undefined
              setPending(undefined)
            }}
          >
            <img
              key={index}
              src={src}
              ref={photo}
              alt={name}
              draggable={false}
              onLoad={(e) => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
              onError={() => setError(t('notes.failed'))}
            />
            {marks.map((m, i) => {
              const badge = badgePoint(m, width, height, 10)
              return (
                <button
                  type="button"
                  data-kind={m.kind}
                  data-mark={i}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey || !e.key.startsWith('Arrow'))
                      return
                    e.preventDefault()
                    e.stopPropagation()
                    if (pending || (edit && edit.index !== i)) return
                    const amount = e.shiftKey ? 0.1 : 0.01
                    const mark = moveMark(
                      m,
                      e.key === 'ArrowLeft' ? -amount : e.key === 'ArrowRight' ? amount : 0,
                      e.key === 'ArrowUp' ? -amount : e.key === 'ArrowDown' ? amount : 0,
                    )
                    if (edit) setEdit({ ...edit, mark })
                    else setNotes(notes.map((note, at) => (at === i ? { ...note, mark } : note)))
                  }}
                  key={i}
                  disabled={saving}
                  aria-label={t('notes.edit', { number: i + offset + 1 })}
                  onClick={(e) => {
                    if (e.detail === 0 && notes[i]) select(i)
                  }}
                  style={
                    m.kind === 'box'
                      ? { left: m.x * width, top: m.y * height, width: m.width * width, height: m.height * height }
                      : { left: badge.x, top: badge.y }
                  }
                >
                  <span
                    style={m.kind === 'box' ? { left: badge.x - m.x * width - 1, top: badge.y - m.y * height - 1 } : {}}
                  >
                    {i + offset + 1}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
        {tools()}
        {panel && (
          <ImageNotesPanel
            inset={inset}
            height={space.height}
            notes={notes}
            offset={offset}
            canUndo={canUndo}
            saving={saving}
            edit={edit}
            editor={editor}
            confirm={confirm}
            restore={restore}
            clear={() => {
              setNotes([])
              cancelEdit()
            }}
            hide={() => setVisible(false)}
            select={select}
            remove={remove}
            setEdit={setEdit}
            cancelEdit={cancelEdit}
            saveEdit={saveEdit}
          />
        )}
      </div>
      {error && (
        <div role="alert" className="media-error">
          {error}
        </div>
      )}
    </dialog>,
    document.body,
  )
}
