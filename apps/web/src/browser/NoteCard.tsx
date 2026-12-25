import type { BrowserPickStep, PickedBox, PickedElement } from '@pitter/protocol'
import { useLayoutEffect, useRef, useState, type ClipboardEvent } from 'react'
import { filesOf } from '../agent/Attachments.js'
import { useI18n } from '../i18n/index.js'
import { ArrowDownIcon, ArrowUpIcon, CloseIcon, CopyIcon, CutIcon, PlusIcon } from '../theme/icons.js'
import { useEscape } from '../theme/useEscape.js'
import { BarButton } from './AddressBar.js'
import { pngOf } from './note-images.js'
import { contain, placeCard } from './note-place.js'

export type NoteDraft = { say: string; ask: boolean; images: string[] }
export const NO_DRAFT: NoteDraft = { say: '', ask: false, images: [] }
const WIDTH = 352
const ARROWS: Record<string, BrowserPickStep['to']> = {
  ArrowUp: 'parent',
  ArrowDown: 'child',
  ArrowLeft: 'previous',
  ArrowRight: 'next',
}
const NOWHERE = { left: 0, top: 0 }

/** 글 칸에 붙인 그림을 받는다. 글이 함께 있으면 글을 붙인다. */
export function pastedImages(e: ClipboardEvent, add: (images: string[]) => void, fail: (e: unknown) => void): void {
  const files = filesOf(e.clipboardData).filter((f) => f.type.startsWith('image/'))
  if (!files.length || e.clipboardData.getData('text/plain')) return
  e.preventDefault()
  void Promise.all(files.map(pngOf)).then(add, fail)
}

/** 붙인 그림들. 누르면 뺀다. */
export function PastedImages({ images, onChange }: { images: string[]; onChange(images: string[]): void }) {
  const { t } = useI18n()
  if (!images.length) return null
  return (
    <div className="browser-note-images">
      {images.map((png, i) => (
        <button
          key={i}
          type="button"
          aria-label={t('pick.dropImage', { n: i + 1 })}
          title={t('pick.dropImage', { n: i + 1 })}
          onClick={() => onChange(images.filter((_, k) => k !== i))}
        >
          <img alt="" src={`data:image/png;base64,${png}`} />
          <CloseIcon size={10} />
        </button>
      ))}
    </div>
  )
}

/**
 * 고른 요소 옆에 뜨는 메모 카드. 페이지는 창 위에 따로 그려지므로, 멈춘 화면을 깔고(data-over-page) 그 위에 놓는다.
 */
export function NoteCard(p: {
  /** 화면 전체를 찍은 그림(data URL). */
  shot: string
  elements: PickedElement[]
  draft: NoteDraft
  busy: boolean
  onDraft(d: NoteDraft): void
  onAdd(d: NoteDraft, send: boolean): void
  onCancel(): void
  onRemove(index: number): void
  /** 하나 더 고른다. 더 담을 수 없으면 없다. */
  onMore: (() => void) | undefined
  onStep(to: BrowserPickStep['to']): void
  onCopy(): void
  onCut(): void
  onFail(e: unknown): void
}) {
  const { t } = useI18n()
  const { elements, draft } = p
  const many = elements.length > 1
  const root = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<PickedBox>({ x: 0, y: 0, width: 0, height: 0 })
  const [at, setAt] = useState(NOWHERE)
  const last = elements.at(-1)?.box
  const place = () => {
    const area = root.current?.getBoundingClientRect()
    if (!area || !card.current) return
    const { naturalWidth = 0, naturalHeight = 0 } = image.current ?? {}
    const v = contain({ width: naturalWidth, height: naturalHeight }, area)
    const target = last
      ? {
          x: v.x + last.x * v.width,
          y: v.y + last.y * v.height,
          width: last.width * v.width,
          height: last.height * v.height,
        }
      : { x: area.width / 2, y: area.height / 2, width: 0, height: 0 }
    const { offsetWidth: width, offsetHeight: height } = card.current
    setView(v)
    setAt(placeCard(target, { width, height }, area))
  }
  const latest = useRef(place)
  useLayoutEffect(() => {
    latest.current = place
  })
  useLayoutEffect(() => {
    const watch = new ResizeObserver(() => latest.current())
    for (const el of [root.current, card.current]) if (el) watch.observe(el)
    return () => watch.disconnect()
  }, [])
  useLayoutEffect(() => latest.current(), [last])
  useEscape(p.onCancel)
  // 여러 그림을 잇따라 붙여도 앞의 것을 잃지 않게 한다.
  const now = useRef(draft)
  useLayoutEffect(() => {
    now.current = draft
  })
  const patch = (d: Partial<NoteDraft>) => {
    now.current = { ...now.current, ...d }
    p.onDraft(now.current)
  }
  const ready = draft.say.trim() !== '' && !p.busy
  return (
    <div ref={root} data-over-page className="browser-note-over">
      <img ref={image} alt="" src={p.shot} onLoad={() => latest.current()} />
      {elements.map(
        (e, i) =>
          e.box && (
            <div
              key={e.ref ?? i}
              className="browser-note-box"
              style={{
                left: view.x + e.box.x * view.width,
                top: view.y + e.box.y * view.height,
                width: e.box.width * view.width,
                height: e.box.height * view.height,
              }}
            >
              {many && <b>{i + 1}</b>}
            </div>
          ),
      )}
      <div
        ref={card}
        role="group"
        aria-label={t('pick.card')}
        className="browser-note-card"
        style={{ ...at, width: WIDTH }}
      >
        <header>
          <div>
            {elements.map((e, i) => (
              <span key={e.ref ?? i} title={e.selector}>
                {many && <b>{i + 1}</b>}
                <span className="browser-clip">{e.label ?? e.selector}</span>
                {many && (
                  <button type="button" aria-label={t('pick.removeOne', { n: i + 1 })} onClick={() => p.onRemove(i)}>
                    <CloseIcon size={10} />
                  </button>
                )}
              </span>
            ))}
          </div>
          <BarButton label={t('pick.parent')} disabled={p.busy} onClick={() => p.onStep('parent')}>
            <ArrowUpIcon size={14} />
          </BarButton>
          <BarButton label={t('pick.child')} disabled={p.busy} onClick={() => p.onStep('child')}>
            <ArrowDownIcon size={14} />
          </BarButton>
          {p.onMore && (
            <BarButton label={t('pick.more')} disabled={p.busy} onClick={p.onMore}>
              <PlusIcon size={14} />
            </BarButton>
          )}
          <BarButton label={t('pick.copyElements')} disabled={p.busy} onClick={p.onCopy}>
            <CopyIcon size={14} />
          </BarButton>
          <BarButton label={t('pick.cutElements')} disabled={p.busy} onClick={p.onCut}>
            <CutIcon size={14} />
          </BarButton>
        </header>
        <textarea
          autoFocus
          rows={4}
          maxLength={8000}
          aria-label={t('pick.say')}
          placeholder={
            many ? t('pick.manyHint', { n: elements.length }) : t(draft.ask ? 'pick.askHint' : 'pick.sayHint')
          }
          value={draft.say}
          onChange={(e) => patch({ say: e.target.value })}
          onPaste={(e) => pastedImages(e, (more) => patch({ images: [...now.current.images, ...more] }), p.onFail)}
          onKeyDown={(e) => {
            // 적은 글이 없으면 방향키로 고른 요소를 옮긴다. 글이 있으면 커서를 옮긴다.
            const to = ARROWS[e.key]
            if (
              to &&
              !draft.say &&
              !e.nativeEvent.isComposing &&
              !e.metaKey &&
              !e.ctrlKey &&
              !e.altKey &&
              !e.shiftKey
            ) {
              e.preventDefault()
              if (!p.busy) p.onStep(to)
              return
            }
            if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.nativeEvent.isComposing) return
            e.preventDefault()
            if (ready) p.onAdd(now.current, false)
          }}
        />
        <PastedImages images={draft.images} onChange={(images) => patch({ images })} />
        <div role="radiogroup" aria-label={t('pick.kind')} className="browser-note-kind">
          {[false, true].map((ask) => (
            <button
              key={String(ask)}
              type="button"
              role="radio"
              aria-checked={draft.ask === ask}
              onClick={() => patch({ ask })}
            >
              {t(ask ? 'pick.kindAsk' : 'pick.kindChange')}
            </button>
          ))}
        </div>
        <footer>
          <button type="button" onClick={p.onCancel}>
            {t('pick.cancel')}
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" disabled={!ready} onClick={() => p.onAdd(now.current, true)}>
            {t('pick.addSend')}
          </button>
          <button type="button" className="main" disabled={!ready} onClick={() => p.onAdd(now.current, false)}>
            {t('pick.add')} <kbd>⌘↵</kbd>
          </button>
        </footer>
      </div>
    </div>
  )
}
