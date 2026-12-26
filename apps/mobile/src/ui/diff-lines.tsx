import { memo } from 'react'
import { FlatList, ScrollView, Text as NativeText, View } from 'react-native'
import { t } from '../i18n'
import type { DiffRow } from '../state/changes'
import { lineHeightOf } from './code-view'
import { EDGE } from './parts'
import { mono, Text, useColors } from './theme'
import { SIZES } from './tokens'

/** The width of one monospace character (a multiple of the font size). */
const CHAR = 0.61

/** One line of a diff. tone sets the background color and mark is the sign next to the line number. */
export type ShownLine =
  | { kind: 'line'; n: number | undefined; mark: string; text: string; tone?: 'add' | 'del' | 'other'; label?: string }
  | { kind: 'fold'; count: number }

/** Keeps only the lines around changes and collapses the rest. */
export function foldLines(lines: Extract<ShownLine, { kind: 'line' }>[], context = 3): ShownLine[] {
  const show = new Uint8Array(lines.length)
  lines.forEach((l, i) => {
    if (l.tone) show.fill(1, Math.max(0, i - context), i + context + 1)
  })
  const out: ShownLine[] = []
  for (let i = 0; i < lines.length;) {
    if (show[i]) {
      out.push(lines[i++]!)
      continue
    }
    let count = 0
    while (i < lines.length && !show[i]) {
      i++
      count++
    }
    out.push({ kind: 'fold', count })
  }
  return out
}

/** The line diff list. Without wrap, long lines scroll sideways. */
export function DiffLines({ rows, fontSize, wrap }: { rows: ShownLine[]; fontSize: number; wrap: boolean }) {
  const digits = String(rows.reduce((m, r) => (r.kind === 'line' ? Math.max(m, r.n ?? 0) : m), 1)).length
  const units = rows.reduce((m, r) => (r.kind === 'line' ? Math.max(m, r.text.length) : m), 0)
  const height = lineHeightOf(fontSize)
  const gutter = Math.ceil((digits + 2) * fontSize * CHAR) + EDGE
  const list = (
    <FlatList
      data={rows}
      keyExtractor={(_r, i) => String(i)}
      renderItem={({ item }) => <Line row={item} {...{ fontSize, height, gutter, wrap }} />}
      initialNumToRender={60}
      maxToRenderPerBatch={60}
      windowSize={11}
      contentContainerStyle={{ paddingBottom: SIZES['space.4'] }}
    />
  )
  if (wrap) return list
  return (
    <ScrollView horizontal bounces={false} contentContainerStyle={{ flexGrow: 1 }}>
      {/* Hangul is wider than monospace characters, so allow plenty of room. */}
      <View style={{ flexGrow: 1, width: gutter + EDGE * 2 + Math.ceil(units * 1.7 * fontSize * CHAR) }}>{list}</View>
    </ScrollView>
  )
}

const Line = memo(function Line({
  row,
  fontSize,
  height,
  gutter,
  wrap,
}: {
  row: ShownLine
  fontSize: number
  height: number
  gutter: number
  wrap: boolean
}) {
  const colors = useColors()
  const type = { fontFamily: mono, fontSize, lineHeight: height, letterSpacing: 0 }
  if (row.kind === 'fold')
    return (
      <View style={{ paddingVertical: SIZES['space.2'], paddingHorizontal: EDGE, backgroundColor: colors.raised }}>
        <Text kind="caption" color="muted">
          {t('diff.fold', { n: row.count })}
        </Text>
      </View>
    )
  const fill = { add: colors.diffAdd, del: colors.diffDel, other: colors.control }
  return (
    <View
      accessible
      accessibilityLabel={[row.label, row.n !== undefined && t('file.line', { n: row.n }), row.text]
        .filter(Boolean)
        .join(', ')}
      style={{ flexDirection: 'row', minHeight: height, backgroundColor: row.tone ? fill[row.tone] : 'transparent' }}
    >
      <NativeText allowFontScaling={false} style={[type, { width: gutter, textAlign: 'right', color: colors.muted }]}>
        {`${row.n ?? ''} ${row.mark}`}
      </NativeText>
      <NativeText
        allowFontScaling={false}
        {...(wrap ? {} : { numberOfLines: 1 })}
        style={[type, { color: colors.body, paddingHorizontal: SIZES['space.2'] }, wrap && { flex: 1 }]}
      >
        {row.text.replaceAll('\t', '    ')}
      </NativeText>
    </View>
  )
})

/** Turns a line diff result into lines on screen. */
export const shownDiff = (rows: DiffRow[]): ShownLine[] =>
  rows.map((r) =>
    r.kind === 'fold'
      ? r
      : {
          kind: 'line',
          n: r.line.new ?? r.line.old,
          text: r.line.text,
          mark: r.line.kind === '-' ? '−' : r.line.kind,
          ...(r.line.kind === '+'
            ? { tone: 'add' as const, label: t('diff.lineAdded') }
            : r.line.kind === '-'
              ? { tone: 'del' as const, label: t('diff.lineRemoved') }
              : {}),
        },
  )
