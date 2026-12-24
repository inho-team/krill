import { StateEffect } from '@codemirror/state'
import { Decoration, ViewPlugin, WidgetType, type ViewUpdate } from '@codemirror/view'
import type { GitBlame } from '@pitter/protocol'
import type { Translate } from '../i18n/index.js'
import { relativeTime } from './CommitGraph.js'
import { diffLines } from './diff.js'

type Ready = Extract<GitBlame, { kind: 'ready' }>
export function blameLines({ headText, ranges, commits }: Ready, text: string) {
  const lines = new Map<number, Ready['commits'][number] | null>()
  let i = 0
  for (const line of diffLines(headText.replaceAll('\r\n', '\n'), text)) {
    if (line.kind === '+') lines.set(line.new!, null)
    if (line.kind !== ' ') continue
    while (i < ranges.length && ranges[i]! + ranges[i + 1]! <= line.old!) i += 3
    if (i < ranges.length && ranges[i]! <= line.old!) lines.set(line.new!, commits[ranges[i + 2]!]!)
  }
  return lines
}
class Author extends WidgetType {
  constructor(
    readonly label: string,
    readonly tooltip: string,
  ) {
    super()
  }
  eq(other: Author) {
    return this.label === other.label && this.tooltip === other.tooltip
  }
  toDOM() {
    const el = document.createElement('span')
    el.className = 'cm-blame'
    el.style.cssText = 'margin-inline-start:2em;color:var(--muted);font-size:.9em;user-select:none;white-space:nowrap'
    el.textContent = this.label
    el.title = this.tooltip
    return el
  }
}

export function inlineBlame(
  load: (known: string | undefined, signal: AbortSignal) => Promise<GitBlame>,
  t: Translate,
  lang: string,
) {
  const redraw = StateEffect.define<void>()
  return ViewPlugin.define(
    (view) => {
      const abort = new AbortController()
      let data: Ready | undefined
      let lines: ReturnType<typeof blameLines> | undefined
      let timer: number | undefined
      let busy = false
      function map() {
        lines = data ? blameLines(data, view.state.doc.toString()) : undefined
        view.dispatch({ effects: redraw.of() })
      }
      async function refresh() {
        if (busy || document.hidden || !view.hasFocus) return
        busy = true
        try {
          const result = await load(data?.headOid, abort.signal).catch(() => undefined)
          if (abort.signal.aborted) return
          if (result?.kind === 'unchanged') view.dispatch({ effects: redraw.of() })
          else {
            data = result?.kind === 'ready' ? result : undefined
            window.clearTimeout(timer)
            map()
          }
        } finally {
          busy = false
        }
      }
      function draw() {
        const { doc, selection } = view.state
        if (!view.hasFocus || !selection.main.empty || selection.ranges.length !== 1) return Decoration.none
        const line = doc.lineAt(selection.main.head)
        const commit = lines?.get(line.number)
        if (commit === undefined) return Decoration.none
        const widget = commit
          ? new Author(
              `${commit.author} · ${relativeTime(t, commit.authorTime)}`,
              `${commit.author} <${commit.authorEmail}>\n${new Date(commit.authorTime).toLocaleString(lang)}\n${commit.oid.slice(0, 8)} ${commit.summary}`,
            )
          : new Author(t('file.uncommitted'), '')
        return Decoration.set([Decoration.widget({ widget, side: 1 }).range(line.to)])
      }
      const interval = window.setInterval(() => void refresh(), 30000)
      void refresh()
      return {
        decorations: Decoration.none,
        update(u: ViewUpdate) {
          if (u.docChanged) {
            lines = undefined
            window.clearTimeout(timer)
            if (data) timer = window.setTimeout(map, 250)
          }
          if (u.focusChanged && view.hasFocus) void refresh()
          if (
            u.docChanged ||
            u.focusChanged ||
            u.selectionSet ||
            u.transactions.some((tr) => tr.effects.some((e) => e.is(redraw)))
          )
            this.decorations = draw()
        },
        destroy() {
          abort.abort()
          window.clearInterval(interval)
          window.clearTimeout(timer)
        },
      }
    },
    { decorations: (p) => p.decorations },
  )
}
