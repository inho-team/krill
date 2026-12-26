import type { FileEntry, FoundFiles, FoundText, GitStatus } from '@pitter/protocol'
import { useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { FlatList, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { t } from '../../../src/i18n'
import { useConnection } from '../../../src/connection/provider'
import { marksIn } from '../../../src/state/changes'
import { dirOf, joinPath, kindOf, nameOf, sortEntries } from '../../../src/state/files'
import { findWorktree } from '../../../src/state/views'
import { Field } from '../../../src/ui/field'
import { Icon, type IconName } from '../../../src/ui/icons'
import { Button, EDGE, openFile, openFiles, Row, Screen, Waiting } from '../../../src/ui/parts'
import { mono, Text, useColors } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'
import { fileProblem, useFiles } from '../../../src/ui/use-files'
import { useGit } from '../../../src/ui/use-git'

export default function Files() {
  const { host, id, path = '' } = useLocalSearchParams<{ host: string; id: string; path?: string }>()
  return <Page key={`${host}/${id}/${path}`} host={host} id={id} path={path} />
}

type Listing = { state: 'loading' } | { state: 'ready'; entries: FileEntry[] } | { state: 'failed'; problem: string }
type Mode = 'name' | 'text'
/** What was found. If key differs from the current search text, the search is still running. */
type Found = { key: string; names?: FoundFiles; text?: FoundText; problem?: string }
type Item =
  | { kind: 'entry'; entry: FileEntry }
  | { kind: 'file'; path: string; count?: number }
  | { kind: 'match'; path: string; line: number; before: string; match: string; after: string }

const ICONS = { image: 'picture', video: 'play', audio: 'play', pdf: 'file', text: 'file' } as const
const iconOf = (path: string): IconName => ICONS[kindOf(path)]
/** Do not search while typing. */
const TYPING_MS = 300

function Page({ host, id, path }: { host: string; id: string; path: string }) {
  const { lists } = useConnection()
  const insets = useSafeAreaInsets()
  const colors = useColors()
  const source = useFiles(host, id)
  const [listing, setListing] = useState<Listing>({ state: 'loading' })
  const [turn, setTurn] = useState(0)
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<Mode>('name')
  const [found, setFound] = useState<Found>({ key: '' })
  // The changed-file marks are an extra. The list shows even if they cannot be read.
  const git = useGit(host, id)
  const [status, setStatus] = useState<GitStatus>()
  useEffect(() => {
    if (!git) return
    const stop = new AbortController()
    git.status(stop.signal).then(setStatus, () => undefined)
    return () => stop.abort()
  }, [git, turn])
  const marks = useMemo(() => (status ? marksIn(status, path) : undefined), [status, path])
  const asked = query.trim()
  const key = asked ? `${mode}:${asked}` : ''

  useEffect(() => {
    if (!source) return
    const stop = new AbortController()
    source.list(path, stop.signal).then(
      (entries) => setListing({ state: 'ready', entries: sortEntries(entries, path) }),
      (e: unknown) => !stop.signal.aborted && setListing({ state: 'failed', problem: fileProblem(e) }),
    )
    return () => stop.abort()
  }, [source, path, turn])

  useEffect(() => {
    if (!source || !key) return
    const stop = new AbortController()
    const fail = (e: unknown) => !stop.signal.aborted && setFound({ key, problem: fileProblem(e) })
    const timer = setTimeout(() => {
      if (mode === 'name') source.find(asked, stop.signal).then((names) => setFound({ key, names }), fail)
      else source.search(asked, stop.signal).then((text) => setFound({ key, text }), fail)
    }, TYPING_MS)
    return () => {
      clearTimeout(timer)
      stop.abort()
    }
  }, [source, key, mode, asked])

  const place = findWorktree(lists, host, id)
  const hostName = lists.hosts?.find((h) => h.id === host)?.name
  const searching = key !== ''
  const result = found.key === key ? found : undefined
  const items: Item[] = !searching
    ? listing.state === 'ready'
      ? listing.entries.map((entry) => ({ kind: 'entry', entry }))
      : []
    : result?.names
      ? result.names.files.map((f) => ({ kind: 'file', path: f.path }))
      : (result?.text?.files.flatMap((f): Item[] => [
          { kind: 'file', path: f.path, count: f.matches.length },
          ...f.matches.map((m) => ({ kind: 'match' as const, path: f.path, ...m })),
        ]) ?? [])
  const waiting = searching ? !result : listing.state === 'loading'
  const problem = searching ? result?.problem : listing.state === 'failed' ? listing.problem : undefined
  const more = searching && (result?.names?.truncated || result?.text?.truncated)
  const empty = !waiting && !problem && items.length === 0

  return (
    <Screen
      back
      linked
      fill
      title={path ? nameOf(path) : t('detail.files')}
      subtitle={[hostName, place?.worktree.branch, dirOf(path)].filter(Boolean).join(' · ')}
    >
      <FlatList
        data={items}
        keyExtractor={(item, i) => (item.kind === 'entry' ? `e/${item.entry.name}` : `${item.kind}/${item.path}/${i}`)}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: insets.bottom + SIZES['space.8'] }}
        ListHeaderComponent={
          <View style={{ padding: EDGE, gap: SIZES['space.2'] }}>
            <Field
              label={t('files.find')}
              placeholder={t('files.findHint')}
              value={query}
              onChangeText={setQuery}
              autoCapitalize="none"
              returnKeyType="search"
              clearButtonMode="while-editing"
            />
            <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
              {(['name', 'text'] as const).map((m) => (
                <Button
                  key={m}
                  label={t(m === 'name' ? 'files.byName' : 'files.byText')}
                  kind={m === mode ? 'primary' : 'secondary'}
                  selected={m === mode}
                  onPress={() => setMode(m)}
                />
              ))}
            </View>
          </View>
        }
        ListFooterComponent={
          <View style={{ paddingHorizontal: EDGE, gap: SIZES['space.3'] }}>
            {waiting && <Waiting />}
            {empty && <Text color="muted">{t(searching ? 'files.none' : 'files.empty')}</Text>}
            {more && (
              <Text kind="support" color="muted">
                {t('files.more')}
              </Text>
            )}
            {problem !== undefined && (
              <>
                <Text color="need" accessibilityLiveRegion="polite">
                  {problem}
                </Text>
                {!searching && (
                  <Button
                    label={t('files.retry')}
                    onPress={() => {
                      setListing({ state: 'loading' })
                      setTurn(turn + 1)
                    }}
                  />
                )}
              </>
            )}
          </View>
        }
        renderItem={({ item, index }) => {
          if (item.kind === 'entry') {
            const { name, dir, link } = item.entry
            const to = joinPath(path, name)
            const mark = marks?.get(name)
            return (
              <Row
                first={index === 0}
                label={[name, dir && t('files.folder'), link && t('files.link'), mark && t(`changes.status.${mark}`)]
                  .filter(Boolean)
                  .join(', ')}
                onPress={() => (dir ? openFiles(host, id, to) : openFile(host, id, to))}
              >
                <Icon name={dir ? 'folder' : iconOf(name)} color={dir ? colors.accentText : colors.muted} />
                <Text color="strong" style={{ flex: 1 }}>
                  {name}
                </Text>
                {link && (
                  <Text kind="caption" color="muted">
                    {t('files.link')}
                  </Text>
                )}
                {mark && (
                  <Text kind="caption" color={mark === 'conflict' ? 'need' : 'accentText'}>
                    {t(`changes.status.${mark}`)}
                  </Text>
                )}
              </Row>
            )
          }
          if (item.kind === 'file')
            return (
              <Row
                first={index === 0}
                label={[item.path, item.count !== undefined && t('files.matches', { n: item.count })]
                  .filter(Boolean)
                  .join(', ')}
                onPress={() => openFile(host, id, item.path)}
              >
                <Icon name={iconOf(item.path)} color={colors.muted} />
                <View style={{ flex: 1 }}>
                  <Text color="strong">{nameOf(item.path)}</Text>
                  {dirOf(item.path) !== '' && (
                    <Text kind="location" color="muted">
                      {dirOf(item.path)}
                    </Text>
                  )}
                </View>
                {item.count !== undefined && (
                  <Text kind="caption" color="muted">
                    {t('files.matches', { n: item.count })}
                  </Text>
                )}
              </Row>
            )
          return (
            <Row
              label={`${t('file.line', { n: item.line })}, ${item.before}${item.match}${item.after}`}
              onPress={() => openFile(host, id, item.path, item.line)}
            >
              <Text kind="location" color="muted" style={{ minWidth: 40, textAlign: 'right' }}>
                {item.line}
              </Text>
              <Text kind="support" numberOfLines={2} style={{ flex: 1, fontFamily: mono }}>
                {item.before.trimStart()}
                <Text kind="support" color="accentText" style={{ fontFamily: mono, fontWeight: '600' }}>
                  {item.match}
                </Text>
                {item.after}
              </Text>
            </Row>
          )
        }}
      />
    </Screen>
  )
}
