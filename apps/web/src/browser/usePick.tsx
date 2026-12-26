import {
  addressOf,
  NOTE_ELEMENTS_MAX,
  notesMessage,
  PAGE_NOTES_MAX,
  type BrowserMark,
  type BrowserPage,
  type BrowserPickStep,
  type BrowserSpaceView,
  type PageNote,
  type PickedElement,
} from '@pitter/protocol'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { ChatIcon, PencilIcon, PickIcon } from '../theme/icons.js'
import { BarButton, browserErrorText } from './AddressBar.js'
import { DrawOverlay } from './draw/DrawOverlay.js'
import { cropBox } from './note-images.js'
import { NO_DRAFT, NoteCard, type NoteDraft } from './NoteCard.js'
import { copyImage, elementsOf, NotesDialog, type Note } from './NotesDialog.js'

const TOLD_MS = 2500
let seq = 0

/** Picking the same element again removes it. */
const toggled = (all: PickedElement[], e: PickedElement) =>
  e.ref !== undefined && all.some((x) => x.ref === e.ref) ? all.filter((x) => x.ref !== e.ref) : [...all, e]
/** A name for the element that holds the text being written. */
const keyOf = (e: PickedElement | undefined) => e?.ref ?? e?.selector ?? ''
const textOf = (all: PickedElement[]) =>
  notesMessage([{ element: all[0]!, others: all.slice(1), say: '' }], []).trimStart()

/** Puts the pick on the clipboard. In the app, focus is on the page, so the screen cannot write it directly. */
async function copy(what: { text: string } | { png: string }): Promise<boolean> {
  const app = window.pitter?.browser?.copy
  if (app) return app(what)
  await ('text' in what ? navigator.clipboard.writeText(what.text) : copyImage(what.png))
  return true
}

/** Numbers the elements with notes and those being picked. Picking makes the app erase the numbers, so they are added again every time it ends (remark). */
function useMarks(
  api: PitterStore['client']['browser'],
  pageId: string | undefined,
  {
    on: can,
    covered,
    page,
    notes,
    chosen,
  }: { on: boolean; covered: boolean; page: BrowserPage | undefined; notes: Note[]; chosen: PickedElement[] },
) {
  const url = page && addressOf(page)
  const [turn, setTurn] = useState(0)
  const marking = useRef<Promise<void>>(Promise.resolve())
  const marked = useRef(false)
  const marks = useMemo((): BrowserMark[] => {
    const here = (e: PickedElement) => e.url === url
    const mark = (e: PickedElement, label: string, outline?: boolean): BrowserMark => ({
      label,
      selector: e.selector,
      ...(e.ref ? { ref: e.ref } : {}),
      ...(outline ? { outline } : {}),
    })
    return [
      ...notes.flatMap((n, i) =>
        'element' in n ? elementsOf(n).flatMap((e) => (here(e) ? mark(e, String(i + 1)) : [])) : [],
      ),
      ...chosen.flatMap((e, i) => (here(e) ? mark(e, String(i + 1), true) : [])),
    ]
  }, [notes, chosen, url])
  // Sent right when the screen changes, so the next pick waits for this.
  useLayoutEffect(() => {
    if (!can || pageId === undefined || covered || page?.loading || (!marks.length && !marked.current)) return
    marked.current = marks.length > 0
    // The note stays even if the number could not be added.
    marking.current = api.mark(pageId, marks).catch(() => {})
  }, [api, can, pageId, covered, page?.loading, page?.loads, marks, turn])
  useEffect(
    () => () => {
      if (marked.current && pageId !== undefined) void api.mark(pageId, []).catch(() => {})
      marked.current = false
    },
    [api, pageId],
  )
  return { url, marking, remark: useCallback(() => setTurn((n) => n + 1), []) }
}

/**
 * Picks elements on the page in this pane, or draws on it, to leave notes, and sends them to a chat together.
 * Works only when the page is placed in the Mac's Pitter window. session: the chat to preselect (the session that created the space).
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
  /** Elements without a written note yet. */
  const [chosen, setChosen] = useState<PickedElement[]>([])
  const current = useRef(chosen)
  useLayoutEffect(() => {
    current.current = chosen
  })
  /** The screen to lay behind the note card while it is open. */
  const [shot, setShot] = useState<string>()
  const [stepping, setStepping] = useState(false)
  /** Text closed before finishing. Kept on its element until picking ends. */
  const [drafts, setDrafts] = useState<Record<string, NoteDraft>>({})
  /** The path taken up through outer elements. Going inward retraces it. */
  const trail = useRef<PickedElement[]>([])
  const going = useRef<AbortController>(undefined)
  const can = on && pageId !== undefined && !!window.pitter?.browser
  const api = store.client.browser
  const stop = useCallback(() => {
    going.current?.abort()
    going.current = undefined
    setPicking(undefined)
  }, [])
  const cancel = useCallback(() => {
    stop()
    setChosen([])
    setShot(undefined)
    setDrafts({})
    trail.current = []
  }, [stop])

  // Ends when leaving the tab or when the page changes.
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
  // Esc is heard on the page side when the page has focus, and here when Pitter has it.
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

  const page = usePitter(store, (s) =>
    pageId === undefined
      ? undefined
      : (s.browserPages[pageId] ?? s.browserSpaces.flatMap((x) => x.pages).find((x) => x.id === pageId)),
  )
  const { url, marking, remark } = useMarks(api, pageId, {
    on: can,
    covered: shot !== undefined || drawing !== undefined,
    page,
    notes,
    chosen,
  })

  const add = (note: PageNote & { images?: string[] }) =>
    setNotes((all) => [...all, { ...note, id: ++seq, withImage: true }].slice(-PAGE_NOTES_MAX))
  const copied = (work: Promise<boolean | void>, say: 'pick.copied' | 'pick.copiedImage' = 'pick.copied') =>
    work.then((ok) => (ok === false ? store.notify(new Error(t('pick.copyFailed'))) : setTold(t(say))), store.notify)
  const copyText = (all: PickedElement[]) => copied(copy({ text: textOf(all) }))
  /** Copies what was picked with C or S while pointing. */
  const copyPicked = async (e: PickedElement) => {
    if (e.key !== 's') return copyText([e])
    if (e.image) return copied(copy({ png: e.image }), 'pick.copiedImage')
    store.notify(new Error(t(e.noImage === 'secret' ? 'pick.secretImage' : 'pick.imageFailed')))
  }
  /** Picks the next one. Must happen after the screen has changed, the page is back and numbering has started. */
  const [resume, setResume] = useState<{ to: 'note' | 'copy' }>()
  const again = (to: 'note' | 'copy' = 'note') => setResume({ to })
  const start = (to: 'note' | 'copy') => {
    if (!can || pageId === undefined || open || drawing || shot !== undefined) return
    stop()
    const mine = new AbortController()
    going.current = mine
    setPicking(to)
    const over = () => going.current !== mine || mine.signal.aborted
    const run = async () => {
      await marking.current
      if (over()) return
      const element = await api.pick(pageId, mine.signal, to === 'copy')
      if (over()) return
      const card = element && to === 'note' && !element.more
      // Opening the card needs a screenshot without numbers, so they are added again after it closes.
      if (!card) remark()
      if (!element) return cancel()
      if (to === 'copy') {
        await copyPicked(element)
        if (over()) return
        stop()
        // Copying with a key continues picking. Esc ends it.
        return element.key ? again('copy') : undefined
      }
      const next = toggled(current.current, element).slice(-NOTE_ELEMENTS_MAX)
      const image = element.more || !next.length ? '' : ((await window.pitter?.browser?.capture(pageId)) ?? '')
      if (over()) return
      stop()
      trail.current = []
      setChosen(next)
      // Continues picking if Shift was held or a picked element was pressed again to remove it.
      if (element.more || !next.length) {
        remark()
        return again()
      }
      setShot(image)
    }
    void run().catch((e: unknown) => {
      if (over()) return
      cancel()
      store.notify(new Error(browserErrorText(e, t)))
    })
  }
  const latest = useRef(start)
  useLayoutEffect(() => {
    latest.current = start
  })
  useEffect(() => {
    if (resume) latest.current(resume.to)
  }, [resume])
  const closeCard = () => {
    setShot(undefined)
    trail.current = []
  }
  const key = keyOf(chosen[0])
  const step = async (to: BrowserPickStep['to']) => {
    const from = chosen.at(-1)
    if (!from?.ref || pageId === undefined || stepping) return
    const back = to === 'child' ? trail.current.pop() : undefined
    let next: PickedElement | undefined = back
    if (!next) {
      setStepping(true)
      try {
        next = (await api.pickStep(pageId, { from: from.ref, to })) ?? undefined
        if (next?.box && next.noImage === 'failed' && shot) {
          const image = await cropBox(shot, next.box).catch(() => '')
          const { noImage: _none, ...rest } = next
          if (image) next = { ...rest, image }
        }
      } catch (e) {
        store.notify(new Error(browserErrorText(e, t)))
      } finally {
        setStepping(false)
      }
    }
    if (!next) return
    if (to === 'parent') trail.current.push(from)
    // After moving sideways, the path taken up no longer leads inside this element.
    else if (to !== 'child') trail.current = []
    const moved = next
    const was = drafts[key]
    const all = [...chosen.slice(0, -1).filter((e) => e.ref !== moved.ref), moved]
    setChosen(all)
    // The text being written follows when the element moves.
    if (was) setDrafts((d) => ({ ...d, [keyOf(all[0])]: was }))
  }
  const startDrawing = () => {
    if (!can || pageId === undefined) return
    cancel()
    void window.pitter?.browser?.capture(pageId).then((image) => {
      if (image) setDrawing({ url: url ?? '', image })
      else store.notify(new Error(t('draw.failed')))
    }, store.notify)
  }
  const full = notes.length >= PAGE_NOTES_MAX

  return {
    start,
    button: can && (
      <PickButtons
        picking={picking !== undefined}
        drawing={drawing !== undefined}
        notes={notes.length}
        onPick={() => (picking ? cancel() : start('note'))}
        onDraw={() => (drawing ? setDrawing(undefined) : startDrawing())}
        onNotes={() => setOpen(true)}
      />
    ),
    below: (
      <>
        {/* Kept while the card opens, so the frozen screen sits in the same place as the page. */}
        <PickBar
          held={shot !== undefined}
          picking={picking}
          told={told}
          chosen={chosen.length}
          onWrite={() => {
            stop()
            if (pageId === undefined) return
            void api
              .mark(pageId, [])
              .then(() => window.pitter?.browser?.capture(pageId))
              .then((image) => setShot(image ?? ''), store.notify)
          }}
          onCopy={() => void copyText(chosen)}
          onClear={() => setChosen([])}
        />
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
                    again()
                  },
                }
              : {})}
            onClose={() => {
              // Those with nothing written count as abandoned.
              setNotes((all) => all.filter((n) => n.say.trim()))
              setOpen(false)
            }}
          />
        )}
      </>
    ),
    over: can && (
      <>
        {drawing && (
          <DrawOverlay
            image={drawing.image}
            onCancel={() => setDrawing(undefined)}
            onCopy={(png) => {
              setDrawing(undefined)
              void copied(copy({ png }))
            }}
            onDone={(image) => {
              setDrawing(undefined)
              add({ drawing: { url: drawing.url, image }, say: '' })
              setOpen(true)
            }}
          />
        )}
        {shot !== undefined && chosen.length > 0 && (
          <NoteCard
            shot={shot}
            elements={chosen}
            draft={drafts[key] ?? NO_DRAFT}
            busy={stepping}
            onDraft={(d) => setDrafts((all) => ({ ...all, [key]: d }))}
            onAdd={(d, send) => {
              add({
                element: chosen[0]!,
                ...(chosen.length > 1 ? { others: chosen.slice(1) } : {}),
                say: d.say.trim(),
                ...(d.ask ? { ask: true } : {}),
                ...(d.images.length ? { images: d.images } : {}),
              })
              setChosen([])
              closeCard()
              setDrafts(({ [key]: _done, ...rest }) => rest)
              if (send) setOpen(true)
              // Continues picking while more can be added. Esc ends it.
              else if (notes.length + 1 < PAGE_NOTES_MAX) again()
            }}
            onCancel={() => {
              setChosen([])
              closeCard()
              again()
            }}
            onRemove={(i) => {
              const rest = chosen.filter((_, k) => k !== i)
              const was = drafts[key]
              trail.current = []
              setChosen(rest)
              if (was && rest[0]) setDrafts((d) => ({ ...d, [keyOf(rest[0])]: was }))
            }}
            onMore={
              chosen.length < NOTE_ELEMENTS_MAX
                ? () => {
                    closeCard()
                    again()
                  }
                : undefined
            }
            onStep={(to) => void step(to)}
            onCopy={() => void copyText(chosen)}
            onCut={() => {
              void copyText(chosen)
              setChosen([])
              closeCard()
              again()
            }}
            onFail={store.notify}
          />
        )}
      </>
    ),
  }
}

function PickButtons(p: {
  picking: boolean
  drawing: boolean
  notes: number
  onPick(): void
  onDraw(): void
  onNotes(): void
}) {
  const { t } = useI18n()
  const full = p.notes >= PAGE_NOTES_MAX
  return (
    <>
      <BarButton label={t('pick.start')} disabled={full} pressed={p.picking} onClick={p.onPick}>
        <PickIcon size={15} />
      </BarButton>
      <BarButton label={t('draw.start')} disabled={full} pressed={p.drawing} onClick={p.onDraw}>
        <PencilIcon size={14} />
      </BarButton>
      {p.notes > 0 && (
        <button type="button" className="browser-notes-count" onClick={p.onNotes}>
          <ChatIcon size={13} />
          {t('pick.notes', { n: p.notes })}
        </button>
      )}
    </>
  )
}

function PickBar(p: {
  picking: 'note' | 'copy' | undefined
  told: string
  /** The card is open and the screen is frozen. */
  held: boolean
  chosen: number
  onWrite(): void
  onCopy(): void
  onClear(): void
}) {
  const { t } = useI18n()
  if (!p.picking && !p.told && !p.held) return null
  const some = p.picking === 'note' && p.chosen > 0
  const hint = p.picking === 'copy' ? 'pick.copyHint' : 'pick.hint'
  return (
    <div className="browser-pick-bar">
      <span role="status" className="browser-clip">
        {p.told || (some ? t('pick.chosen', { n: p.chosen }) : t(hint))}
      </span>
      {some && (
        <>
          <button type="button" className="text" onClick={p.onWrite}>
            {t('pick.write')}
          </button>
          <button type="button" className="text" onClick={p.onCopy}>
            {t('pick.copyElements')}
          </button>
          <button type="button" className="text" onClick={p.onClear}>
            {t('pick.clearChosen')}
          </button>
        </>
      )}
    </div>
  )
}
