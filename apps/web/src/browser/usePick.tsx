import { addressOf, notesMessage, PAGE_NOTES_MAX, type BrowserSpaceView, type PickedElement } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { ChatIcon, PencilIcon, PickIcon } from '../theme/icons.js'
import { BarButton, browserErrorText } from './AddressBar.js'
import { DrawOverlay } from './draw/DrawOverlay.js'
import { copyImage, NotesDialog, type Note } from './NotesDialog.js'

const TOLD_MS = 2500
let seq = 0

/**
 * 이 칸에 놓인 페이지에서 요소를 고르거나 그 위에 그려 메모로 남기고, 모아서 채팅에 보낸다.
 * 페이지가 맥의 Pitter 창에 놓여 있을 때만 된다. session: 먼저 고를 채팅(공간을 만든 세션).
 */
export function usePick(
  store: PitterStore,
  pageId: string | undefined,
  on: boolean,
  session?: BrowserSpaceView['session'],
): { button: ReactNode; below: ReactNode; over: ReactNode; start(to: 'note' | 'copy'): void } {
  const { t } = useI18n()
  const [picking, setPicking] = useState<'note' | 'copy'>()
  const [notes, setNotes] = useState<Note[]>([])
  const [open, setOpen] = useState(false)
  const [drawing, setDrawing] = useState<{ url: string; image: string }>()
  const [told, setTold] = useState('')
  const going = useRef<AbortController>(undefined)
  const can = on && pageId !== undefined && !!window.pitter?.browser
  const cancel = useCallback(() => {
    going.current?.abort()
    going.current = undefined
    setPicking(undefined)
  }, [])

  // 탭을 떠나거나 페이지가 바뀌면 끝낸다.
  useEffect(
    () =>
      can
        ? () => {
            cancel()
            setDrawing(undefined)
          }
        : undefined,
    [can, pageId, cancel],
  )
  // 페이지에 초점이 있으면 페이지 쪽에서, Pitter에 있으면 여기서 Esc를 듣는다.
  useEffect(() => {
    if (!picking) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && cancel()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [picking, cancel])
  useEffect(() => {
    if (!told) return
    const timer = setTimeout(() => setTold(''), TOLD_MS)
    return () => clearTimeout(timer)
  }, [told])

  const add = (what: { element: PickedElement } | { drawing: { url: string; image: string } }) => {
    setNotes((all) => [...all, { ...what, id: ++seq, say: '', withImage: true }].slice(-PAGE_NOTES_MAX))
    setOpen(true)
  }
  const copied = (work: Promise<void>) => void work.then(() => setTold(t('pick.copied')), store.notify)
  const start = (to: 'note' | 'copy') => {
    if (!can || pageId === undefined || open || drawing) return
    cancel()
    const stop = new AbortController()
    going.current = stop
    setPicking(to)
    void store.client.browser
      .pick(pageId, stop.signal)
      .then(
        (element) => {
          if (!element || stop.signal.aborted) return
          if (to === 'note') add({ element })
          else copied(navigator.clipboard.writeText(notesMessage([{ element, say: '' }], []).trimStart()))
        },
        (e: unknown) => {
          if (!stop.signal.aborted) store.notify(new Error(browserErrorText(e, t)))
        },
      )
      .finally(() => going.current === stop && cancel())
  }
  const latest = useRef(start)
  useEffect(() => {
    latest.current = start
  })
  const startDrawing = () => {
    if (!can || pageId === undefined) return
    cancel()
    const { browserPages, browserSpaces } = store.get()
    const page = browserPages[pageId] ?? browserSpaces.flatMap((s) => s.pages).find((p) => p.id === pageId)
    const url = page ? addressOf(page) : ''
    void window.pitter?.browser?.capture(pageId).then((image) => {
      if (image) setDrawing({ url, image })
      else store.notify(new Error(t('draw.failed')))
    }, store.notify)
  }
  const full = notes.length >= PAGE_NOTES_MAX

  return {
    start,
    button: can && (
      <>
        <BarButton
          label={t('pick.start')}
          disabled={full}
          pressed={picking !== undefined}
          onClick={() => (picking ? cancel() : start('note'))}
        >
          <PickIcon size={15} />
        </BarButton>
        <BarButton
          label={t('draw.start')}
          disabled={full}
          pressed={drawing !== undefined}
          onClick={() => (drawing ? setDrawing(undefined) : startDrawing())}
        >
          <PencilIcon size={14} />
        </BarButton>
        {notes.length > 0 && (
          <button type="button" className="browser-notes-count" onClick={() => setOpen(true)}>
            <ChatIcon size={13} />
            {t('pick.notes', { n: notes.length })}
          </button>
        )}
      </>
    ),
    below: (
      <>
        {(picking || told) && (
          <div role="status" style={{ flex: 'none', padding: '6px 10px 0', fontSize: 12, color: 'var(--text4)' }}>
            {told || t(picking === 'copy' ? 'pick.copyHint' : 'pick.hint')}
          </div>
        )}
        {open && notes.length > 0 && (
          <NotesDialog
            store={store}
            notes={notes}
            onChange={setNotes}
            {...(session ? { session } : {})}
            {...(can && !full
              ? {
                  onMore: () => {
                    setNotes((all) => all.filter((n) => n.say.trim()))
                    setOpen(false)
                    setTimeout(() => latest.current('note'))
                  },
                }
              : {})}
            onClose={() => {
              // 아무 말도 적지 않은 것은 그만둔 것으로 본다.
              setNotes((all) => all.filter((n) => n.say.trim()))
              setOpen(false)
            }}
          />
        )}
      </>
    ),
    over: can && drawing && (
      <DrawOverlay
        image={drawing.image}
        onCancel={() => setDrawing(undefined)}
        onCopy={(png) => {
          setDrawing(undefined)
          copied(copyImage(png))
        }}
        onDone={(image) => {
          setDrawing(undefined)
          add({ drawing: { url: drawing.url, image } })
        }}
      />
    ),
  }
}
