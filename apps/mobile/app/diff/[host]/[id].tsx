import type { GitDiff } from '@pitter/protocol'
import { useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { t } from '../../../src/i18n'
import { diffView } from '../../../src/state/changes'
import { codeFont, codeWrap } from '../../../src/state/device-prefs'
import { dirOf, nameOf } from '../../../src/state/files'
import { DiffLines, shownDiff } from '../../../src/ui/diff-lines'
import { Button, EDGE, openFile, Screen, Waiting } from '../../../src/ui/parts'
import { Text } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'
import { gitProblem, useGit } from '../../../src/ui/use-git'

type Loaded = { state: 'loading' } | { state: 'ready'; diff: GitDiff } | { state: 'failed'; problem: string }

export default function Diff() {
  const { host, id, path, staged } = useLocalSearchParams<{ host: string; id: string; path: string; staged?: string }>()
  const source = useGit(host, id)
  const insets = useSafeAreaInsets()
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
  const rows = useMemo(() => (view?.state === 'text' ? shownDiff(view.rows) : []), [view])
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
      {rows.length > 0 && <DiffLines rows={rows} fontSize={fontSize} wrap={wrap} />}
    </Screen>
  )
}
