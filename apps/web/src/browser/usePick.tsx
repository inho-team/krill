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

/** 같은 요소를 다시 고르면 뺀다. */
const toggled = (all: PickedElement[], e: PickedElement) =>
  e.ref !== undefined && all.some((x) => x.ref === e.ref) ? all.filter((x) => x.ref !== e.ref) : [...all, e]
/** 적던 글을 붙여 둘 요소의 이름. */
const keyOf = (e: PickedElement | undefined) => e?.ref ?? e?.selector ?? ''
const textOf = (all: PickedElement[]) =>
  notesMessage([{ element: all[0]!, others: all.slice(1), say: '' }], []).trimStart()

/** 고른 것을 클립보드에 넣는다. 앱에서는 초점이 페이지에 있어 화면이 직접 쓰지 못한다. */
async function copy(what: { text: string } | { png: string }): Promise<boolean> {
  const app = window.pitter?.browser?.copy
  if (app) return app(what)
  await ('text' in what ? navigator.clipboard.writeText(what.text) : copyImage(what.png))
  return true
}

/** 메모를 남긴 요소와 고르는 중인 요소에 번호를 붙인다. 고르면 앱이 번호를 지우므로, 마칠 때마다 다시 붙인다(remark). */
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
  // 이어서 고르기가 이 일을 기다리도록 화면을 바꾸는 때에 바로 보낸다.
  useLayoutEffect(() => {
    if (!can || pageId === undefined || covered || page?.loading || (!marks.length && !marked.current)) return
    marked.current = marks.length > 0
    // 번호를 붙이지 못해도 메모는 남는다.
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
  /** 아직 메모를 적지 않은 요소들. */
  const [chosen, setChosen] = useState<PickedElement[]>([])
  const current = useRef(chosen)
  useLayoutEffect(() => {
    current.current = chosen
  })
  /** 메모 카드가 열렸으면 그 뒤에 깔 화면. */
  const [shot, setShot] = useState<string>()
  const [stepping, setStepping] = useState(false)
  /** 적다가 닫은 글. 고르기를 끝낼 때까지 그 요소에 남긴다. */
  const [drafts, setDrafts] = useState<Record<string, NoteDraft>>({})
  /** 바깥 요소로 올라온 길. 안으로 가면 되짚는다. */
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
  /** 가리킨 채 C나 S로 고른 것을 복사한다. */
  const copyPicked = async (e: PickedElement) => {
    if (e.key !== 's') return copyText([e])
    if (e.image) return copied(copy({ png: e.image }), 'pick.copiedImage')
    store.notify(new Error(t(e.noImage === 'secret' ? 'pick.secretImage' : 'pick.imageFailed')))
  }
  /** 이어서 고른다. 화면이 바뀌어 페이지가 돌아오고 번호를 붙이기 시작한 다음이어야 한다. */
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
      // 카드를 열 때는 번호 없는 화면을 찍어야 하므로, 카드를 닫은 뒤에 다시 붙인다.
      if (!card) remark()
      if (!element) return cancel()
      if (to === 'copy') {
        await copyPicked(element)
        if (over()) return
        stop()
        // 키로 복사하면 이어서 고른다. Esc를 누르면 끝난다.
        return element.key ? again('copy') : undefined
      }
      const next = toggled(current.current, element).slice(-NOTE_ELEMENTS_MAX)
      const image = element.more || !next.length ? '' : ((await window.pitter?.browser?.capture(pageId)) ?? '')
      if (over()) return
      stop()
      trail.current = []
      setChosen(next)
      // Shift를 눌렀거나 고른 것을 다시 눌러 뺐으면 이어서 고른다.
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
    // 옆으로 가면 올라온 길이 더는 이 요소의 안쪽이 아니다.
    else if (to !== 'child') trail.current = []
    const moved = next
    const was = drafts[key]
    const all = [...chosen.slice(0, -1).filter((e) => e.ref !== moved.ref), moved]
    setChosen(all)
    // 요소를 옮겨도 적던 글은 따라간다.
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
        {/* 카드를 여는 동안에도 두어, 멈춘 화면이 페이지와 같은 자리에 놓이게 한다. */}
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
              // 아무 말도 적지 않은 것은 그만둔 것으로 본다.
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
              // 더 담을 수 있으면 이어서 고른다. Esc를 누르면 끝난다.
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
  /** 카드를 열어 화면이 멈춰 있다. */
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
