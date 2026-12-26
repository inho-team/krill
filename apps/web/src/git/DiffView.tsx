import { usePitterSettings } from '../settings/SettingsProvider.js'
import type { ReviewNote } from '@pitter/protocol'
import { Fragment, useMemo, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { diffLines, foldDiff, takeParts, splitRows, type DiffLine } from './diff.js'
import { NoteCard, NoteEditor } from './NoteCard.js'
import { linesAt, type NoteSpot } from './notes.js'

const COLOR = { ' ': 'var(--text3)', '+': 'var(--green)', '-': 'var(--redtext)' } as const
const BG = { ' ': undefined, '+': 'rgba(127,209,160,.08)', '-': 'rgba(245,154,146,.08)' } as const
/** The number of lines drawn at once. A large new file has nothing to fold. */
const PAGE = 1500

/** The notes on this file and how to change them. true if saved. */
export type DiffNotes = {
  list: ReviewNote[]
  add(spot: NoteSpot, text: string): Promise<boolean>
  edit(id: string, text: string): Promise<boolean>
  remove(id: string): void
}

/** Text diff. Shows only the surroundings of changes, and folded parts can be expanded. Press a line number to add a note. */
export function DiffView({ original, modified, notes }: { original: string; modified: string; notes?: DiffNotes }) {
  const { t } = useI18n()
  const { settings } = usePitterSettings()
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set())
  const [limit, setLimit] = useState(PAGE)
  // The selected line. Holds the code as it was when pressed, so the note can tell if the file changes while writing.
  const [pick, setPick] = useState<NoteSpot & { anchor: number }>()
  const [text, setText] = useState('')
  const lines = useMemo(() => diffLines(original, modified), [original, modified])
  const list = notes?.list
  const { placed, moved } = useMemo(() => {
    const here = (n: ReviewNote) =>
      linesAt(n.side === 'old' ? original : modified, n.startLine, n.endLine) === n.excerpt
    const placed = new Map<string, ReviewNote[]>()
    const moved: ReviewNote[] = []
    for (const n of list ?? []) {
      const key = `${n.side}:${n.endLine}`
      if (here(n)) placed.set(key, [...(placed.get(key) ?? []), n])
      else moved.push(n)
    }
    return { placed, moved }
  }, [list, original, modified])
  const parts = useMemo(
    () => foldDiff(lines, (l) => placed.has(`old:${l.old}`) || placed.has(`new:${l.new}`)),
    [lines, placed],
  )

  const cards = (all: ReviewNote[], stale: boolean) =>
    notes &&
    all.map((n) => (
      <NoteCard
        key={n.id}
        note={n}
        moved={stale}
        onEdit={(value) => notes.edit(n.id, value)}
        onDelete={() => notes.remove(n.id)}
      />
    ))
  const same = lines.every((l) => l.kind === ' ')
  if (same)
    return (
      <div style={{ flex: 1, minWidth: 0, overflow: 'auto', containerType: 'inline-size' }}>
        <div style={{ padding: 16, fontSize: 12.5, color: 'var(--muted)' }}>
          {t(original === modified ? 'file.same' : 'file.sameLines')}
        </div>
        {cards([...placed.values()].flat(), false)}
        {cards(moved, true)}
      </div>
    )
  const digits = String(Math.max(lines.findLast((l) => l.old)?.old ?? 0, lines.findLast((l) => l.new)?.new ?? 0)).length
  const shown = takeParts(
    parts.map((p) => (!settings.diffCollapseUnchangedRegions || opened.has(p.from) ? { ...p, folded: false } : p)),
    limit,
  )
  const choose = (l: DiffLine) => {
    const at = pick && l[pick.side]
    const side = at ? pick.side : l.new ? 'new' : 'old'
    const line = at ?? l[side]!
    const anchor = at ? pick.anchor : line
    const [startLine, endLine] = [Math.min(anchor, line), Math.max(anchor, line)]
    const excerpt = linesAt(side === 'old' ? original : modified, startLine, endLine)
    setPick({ side, anchor, startLine, endLine, excerpt })
  }
  const close = () => {
    setPick(undefined)
    setText('')
  }
  const picked = (l: DiffLine) => {
    const at = pick && l[pick.side]
    return !!at && at >= pick.startLine && at <= pick.endLine
  }
  const split = settings.diffDefaultView === 'side-by-side'
  const cell = (l: DiffLine | undefined) =>
    l ? (
      <Line line={l} digits={digits} picked={picked(l)} {...(notes ? { onPick: () => choose(l) } : {})} />
    ) : (
      <div aria-hidden />
    )
  const annotations = (l: DiffLine | undefined) =>
    l && (
      <>
        {l.old && cards(placed.get(`old:${l.old}`) ?? [], false)}
        {l.new && cards(placed.get(`new:${l.new}`) ?? [], false)}
        {notes && pick && l[pick.side] === pick.endLine && (
          <NoteEditor
            spot={pick}
            text={text}
            onText={setText}
            onSave={(value) => {
              const { anchor: _, ...spot } = pick
              return notes.add(spot, value)
            }}
            onCancel={close}
          />
        )}
      </>
    )
  const row = (l: DiffLine, key: number) => (
    <Fragment key={key}>
      {cell(l)}
      {annotations(l)}
    </Fragment>
  )
  const renderLines = (slice: DiffLine[], from: number) =>
    split
      ? splitRows(slice).map((pair, i) => (
          <Fragment key={from + i}>
            <div className="diff-pair">
              {cell(pair.old)}
              {cell(pair.new)}
            </div>
            {annotations(pair.old)}
            {annotations(pair.new)}
          </Fragment>
        ))
      : slice.map((l, i) => row(l, from + i))
  return (
    <div
      className="mono"
      style={{
        flex: 1,
        minWidth: 0,
        overflow: 'auto',
        containerType: 'inline-size',
        fontSize: 12.5,
        lineHeight: 1.6,
      }}
    >
      <div style={{ minWidth: settings.diffWordWrap ? 0 : 'max-content', padding: '8px 0' }}>
        {split && (
          <div className="diff-pair diff-heading">
            <span>{t('settings.beforeDiff')}</span>
            <span>{t('settings.afterDiff')}</span>
          </div>
        )}
        {cards(moved, true)}
        {shown.parts.map((p) =>
          p.folded ? (
            <button
              key={`fold-${p.from}`}
              data-fold={p.count}
              onClick={() => setOpened(new Set([...opened, p.from]))}
              style={{
                display: 'block',
                width: '100%',
                minHeight: 28,
                padding: '0 16px',
                textAlign: 'left',
                fontSize: 11.5,
                color: 'var(--muted)',
                background: 'var(--surface)',
              }}
            >
              {t('file.unfold', { n: p.count })}
            </button>
          ) : (
            renderLines(lines.slice(p.from, p.from + p.count), p.from)
          ),
        )}
        {shown.more && (
          <button
            onClick={() => setLimit(limit + PAGE)}
            style={{ minHeight: 44, padding: '0 16px', fontSize: 12.5, color: 'var(--accent)' }}
          >
            {t('file.more')}
          </button>
        )}
      </div>
    </div>
  )
}

function Line({
  line: l,
  digits,
  picked,
  onPick,
}: {
  line: DiffLine
  digits: number
  picked: boolean
  onPick?: () => void
}) {
  const { t } = useI18n()
  const { settings } = usePitterSettings()
  const number = (n: number | undefined) => (
    <span style={{ width: `${digits}ch`, textAlign: 'right', flex: 'none' }}>{n}</span>
  )
  const gutter = {
    display: 'flex',
    alignItems: 'center',
    gap: '1ch',
    padding: '0 1ch',
    flex: 'none',
    fontFamily: 'inherit',
    fontSize: 'inherit',
    lineHeight: 'inherit',
    color: picked ? 'var(--accent)' : 'var(--muted)',
    userSelect: 'none',
    WebkitUserSelect: 'none',
  } as const
  const numbers = (
    <>
      {(settings.diffDefaultView === 'inline' || l.old !== undefined) && number(l.old)}
      {(settings.diffDefaultView === 'inline' || l.new !== undefined) && number(l.new)}
    </>
  )
  return (
    <div
      className="diff-line"
      data-diff={l.kind}
      style={{ display: 'flex', alignItems: 'center', background: picked ? 'var(--active)' : BG[l.kind] }}
    >
      {onPick ? (
        <button
          aria-label={
            (settings.diffDefaultView === 'inline'
              ? ''
              : t(l.old ? 'settings.beforeDiff' : 'settings.afterDiff') + ' · ') +
            t('note.add', { line: l.new ?? l.old! })
          }
          aria-pressed={picked}
          // Tabbing through unchanged lines too would take hundreds of presses.
          tabIndex={l.kind === ' ' ? -1 : 0}
          onClick={onPick}
          style={{ ...gutter, alignSelf: 'stretch' }}
        >
          {numbers}
        </button>
      ) : (
        <span aria-hidden style={gutter}>
          {numbers}
        </span>
      )}
      <span
        style={{
          whiteSpace: settings.diffWordWrap ? 'pre-wrap' : 'pre',
          overflowWrap: 'anywhere',
          minWidth: 0,
          paddingRight: 16,
          color: COLOR[l.kind],
        }}
      >
        <span style={{ userSelect: 'none', WebkitUserSelect: 'none' }}>{l.kind} </span>
        {settings.diffShowWhitespace ? l.text.replaceAll(' ', '·').replaceAll('\t', '→\t') : l.text}
      </span>
    </div>
  )
}
