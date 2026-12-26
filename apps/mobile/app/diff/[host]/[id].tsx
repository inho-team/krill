import type { GitDiff } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RequestFailed } from '../../../src/connection/api'
import { useConnection } from '../../../src/connection/provider'
import { t } from '../../../src/i18n'
import { diffView } from '../../../src/state/changes'
import { codeFont, codeWrap } from '../../../src/state/device-prefs'
import { dirOf, nameOf } from '../../../src/state/files'
import { DiffLines, shownDiff } from '../../../src/ui/diff-lines'
import { Button, EDGE, openFile, Screen, Waiting } from '../../../src/ui/parts'
import { Text, useColors } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'
import { gitProblem, useGit } from '../../../src/ui/use-git'

type Loaded = { state: 'loading' } | { state: 'ready'; diff: GitDiff } | { state: 'failed'; problem: string }

export default function Diff() {
  const { host, id, path, staged } = useLocalSearchParams<{ host: string; id: string; path: string; staged?: string }>()
  const source = useGit(host, id)
  const insets = useSafeAreaInsets()
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  const [turn, setTurn] = useState(0)
  // Follow the text size and line wrapping chosen in the file view.
  const [fontSize] = useState(codeFont)
  const [wrap] = useState(codeWrap)
  const isStaged = staged === '1'
  const colors = useColors()
  const linked = useConnection().phase.kind === 'connected'
  /** Confirmation before discarding. If fresh, it is a new file and disappears from the disk. */
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const discard = async () => {
    if (!source) return
    setBusy(true)
    setProblem('')
    try {
      // Check the current state and discard only if it is still that state.
      const now = await source.discardable()
      const mine = now.find((c) => c.path === path && (c.area === 'staged') === isStaged)
      if (!mine) return setProblem(t('discard.gone'))
      const r = await source.discard([mine])
      if (r.state === 'discarded') return router.back()
      setProblem(t('discard.changed'))
      setLoaded({ state: 'loading' })
      setTurn((n) => n + 1)
    } catch (e) {
      const lost = e instanceof RequestFailed && (e.reason === 'unreachable' || e.code === 'outcome_unknown')
      setProblem(lost ? t('changes.unknown') : gitProblem(e))
    } finally {
      setBusy(false)
      setAsking(false)
    }
  }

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
  // An empty base means a newly created file.
  const fresh = loaded.state === 'ready' && loaded.diff.kind === 'text' && loaded.diff.original === '' && !isStaged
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
            gap: SIZES['space.2'],
            borderTopWidth: 1,
            borderTopColor: colors.lineSubtle,
            backgroundColor: colors.raised,
          }}
        >
          {problem !== '' && (
            <Text kind="support" color="need" accessibilityLiveRegion="polite">
              {problem}
            </Text>
          )}
          {asking ? (
            <>
              <Text kind="row-title" color="strong" accessibilityRole="header">
                {t('discard.title')}
              </Text>
              <Text kind="support" color="need">
                {t(fresh ? 'discard.delete' : 'discard.restore')}
              </Text>
              <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
                <View style={{ flex: 1 }}>
                  <Button label={t('changes.cancel')} disabled={busy} onPress={() => setAsking(false)} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button kind="danger" label={t('discard.do')} busy={busy} onPress={() => void discard()} />
                </View>
              </View>
            </>
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
              <Button label={t('diff.openFile')} onPress={() => openFile(host, id, path)} />
              <Button
                label={t('discard.open')}
                disabled={!linked || loaded.state !== 'ready'}
                onPress={() => {
                  setProblem('')
                  setAsking(true)
                }}
              />
            </View>
          )}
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
