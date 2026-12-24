import type { GitDiff } from '@pitter/protocol'
import { useLocalSearchParams } from 'expo-router'
import { memo, useEffect, useMemo, useState } from 'react'
import { FlatList, ScrollView, Text as NativeText, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { t } from '../../../src/i18n'
import { diffView, type DiffRow } from '../../../src/state/changes'
import { codeFont, codeWrap } from '../../../src/state/device-prefs'
import { dirOf, nameOf } from '../../../src/state/files'
import { lineHeightOf } from '../../../src/ui/code-view'
import { Button, EDGE, openFile, Screen, Waiting } from '../../../src/ui/parts'
import { mono, Text, useColors } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'
import { gitProblem, useGit } from '../../../src/ui/use-git'

/** 고정폭 글자 하나의 너비(글자 크기의 배수). */
const CHAR = 0.61

type Loaded = { state: 'loading' } | { state: 'ready'; diff: GitDiff } | { state: 'failed'; problem: string }

export default function Diff() {
  const { host, id, path, staged } = useLocalSearchParams<{ host: string; id: string; path: string; staged?: string }>()
  const source = useGit(host, id)
  const insets = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  const [turn, setTurn] = useState(0)
  // 파일 보기에서 고른 글자 크기와 줄 바꿈을 따른다.
  const [fontSize] = useState(codeFont)
  const [wrap] = useState(codeWrap)
  const isStaged = staged === '1'

  useEffect(() => {
    if (!source) return
    const stop = new AbortController()
    source.diff(path, isStaged, stop.signal).then(
      (diff) => setLoaded({ state: 'ready', diff }),
      (e: unknown) => !stop.signal.aborted && setLoaded({ state: 'failed', problem: gitProblem(e) }),
    )
    return () => stop.abort()
  }, [source, path, isStaged, turn])

  const view = useMemo(() => (loaded.state === 'ready' ? diffView(loaded.diff) : undefined), [loaded])
  const rows = view?.state === 'text' ? view.rows : []
  const digits = String(
    rows.reduce((m, r) => (r.kind === 'line' ? Math.max(m, r.line.new ?? 0, r.line.old ?? 0) : m), 1),
  ).length
  const units = rows.reduce((m, r) => (r.kind === 'line' ? Math.max(m, r.line.text.length) : m), 0)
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
  return (
    <Screen
      back
      linked
      fill
      wide
      title={nameOf(path)}
      subtitle={[
        t(isStaged ? 'diff.staged' : 'diff.unstaged'),
        view?.state === 'text' && view.added > 0 && t('diff.added', { n: view.added }),
        view?.state === 'text' && view.removed > 0 && t('diff.removed', { n: view.removed }),
        dirOf(path),
      ]
        .filter(Boolean)
        .join(' · ')}
      footer={
        <View
          style={{
            paddingHorizontal: EDGE + Math.max(insets.left, insets.right),
            paddingTop: SIZES['space.2'],
            paddingBottom: insets.bottom + SIZES['space.2'],
          }}
        >
          <Button label={t('diff.openFile')} onPress={() => openFile(host, id, path)} />
        </View>
      }
    >
      {loaded.state === 'loading' && (
        <View style={{ padding: EDGE }}>
          <Waiting />
        </View>
      )}
      {loaded.state === 'failed' && (
        <View style={{ padding: EDGE, gap: SIZES['space.3'] }}>
          <Text color="need" accessibilityLiveRegion="polite">
            {loaded.problem}
          </Text>
          <Button
            label={t('files.retry')}
            onPress={() => {
              setLoaded({ state: 'loading' })
              setTurn(turn + 1)
            }}
          />
        </View>
      )}
      {view && view.state !== 'text' && (
        <Text color="muted" style={{ padding: EDGE }}>
          {t(view.state === 'large' ? 'diff.large' : 'diff.binary')}
        </Text>
      )}
      {view?.state === 'text' && rows.length === 0 && (
        <Text color="muted" style={{ padding: EDGE }}>
          {t('diff.same')}
        </Text>
      )}
      {view?.state === 'text' &&
        rows.length > 0 &&
        (wrap ? (
          list
        ) : (
          <ScrollView horizontal bounces={false} contentContainerStyle={{ flexGrow: 1 }}>
            <View style={{ width: Math.max(width, gutter + EDGE * 2 + Math.ceil(units * 1.7 * fontSize * CHAR)) }}>
              {list}
            </View>
          </ScrollView>
        ))}
    </Screen>
  )
}

const Line = memo(function Line({
  row,
  fontSize,
  height,
  gutter,
  wrap,
}: {
  row: DiffRow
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
  const { kind, text } = row.line
  const n = row.line.new ?? row.line.old
  return (
    <View
      accessible
      accessibilityLabel={[
        kind === '+' ? t('diff.lineAdded') : kind === '-' ? t('diff.lineRemoved') : '',
        t('file.line', { n: n ?? 0 }),
        text,
      ]
        .filter(Boolean)
        .join(', ')}
      style={{
        flexDirection: 'row',
        minHeight: height,
        backgroundColor: kind === '+' ? colors.diffAdd : kind === '-' ? colors.diffDel : 'transparent',
      }}
    >
      <NativeText allowFontScaling={false} style={[type, { width: gutter, textAlign: 'right', color: colors.muted }]}>
        {`${n} ${kind === ' ' ? ' ' : kind === '-' ? '−' : '+'}`}
      </NativeText>
      <NativeText
        allowFontScaling={false}
        {...(wrap ? {} : { numberOfLines: 1 })}
        style={[type, { color: colors.body, paddingHorizontal: SIZES['space.2'] }, wrap && { flex: 1 }]}
      >
        {text.replaceAll('\t', '    ')}
      </NativeText>
    </View>
  )
})
