import type { GitCommit, GitHistory } from '@pitter/protocol'
import * as Clipboard from 'expo-clipboard'
import { useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { FlatList, Pressable, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection } from '../../../src/connection/provider'
import { t } from '../../../src/i18n'
import { ago } from '../../../src/i18n/text'
import { findWorktree } from '../../../src/state/views'
import { Button, EDGE, Screen, Waiting } from '../../../src/ui/parts'
import { mono, Text, useColors } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'
import { gitProblem, useGit } from '../../../src/ui/use-git'
import { useNow } from '../../../src/ui/use-now'

const PAGE = 50

export default function History() {
  const { host, id } = useLocalSearchParams<{ host: string; id: string }>()
  const { lists } = useConnection()
  const source = useGit(host, id)
  const insets = useSafeAreaInsets()
  const now = useNow()
  const [limit, setLimit] = useState(PAGE)
  const [history, setHistory] = useState<GitHistory>()
  /** The request that was read. If it differs from the current one, reading is still in progress. */
  const [settled, setSettled] = useState('')
  const [problem, setProblem] = useState('')
  const [open, setOpen] = useState('')
  const [copied, setCopied] = useState('')
  const [turn, setTurn] = useState(0)
  const key = `${limit}/${turn}`

  useEffect(() => {
    if (!source) return
    const stop = new AbortController()
    source.history(limit, stop.signal).then(
      (next) => {
        setHistory(next)
        setProblem('')
        setSettled(key)
      },
      (e: unknown) => {
        if (stop.signal.aborted) return
        setProblem(gitProblem(e))
        setSettled(key)
      },
    )
    return () => stop.abort()
  }, [source, limit, key])

  const place = findWorktree(lists, host, id)
  const hostName = lists.hosts?.find((h) => h.id === host)?.name
  const waiting = settled !== key
  return (
    <Screen
      back
      linked
      fill
      title={t('history.title')}
      subtitle={[hostName, place?.repo.name, place?.worktree.branch].filter(Boolean).join(' · ')}
    >
      <FlatList
        data={history?.commits ?? []}
        extraData={`${open}/${copied}/${now}`}
        keyExtractor={(c) => c.id}
        contentContainerStyle={{ paddingBottom: insets.bottom + SIZES['space.8'] }}
        renderItem={({ item, index }) => (
          <Commit
            commit={item}
            first={index === 0}
            now={now}
            open={open === item.id}
            copied={copied === item.id}
            onPress={() => setOpen(open === item.id ? '' : item.id)}
            onCopy={() => void Clipboard.setStringAsync(item.id).then(() => setCopied(item.id))}
          />
        )}
        ListFooterComponent={
          <View style={{ padding: EDGE, gap: SIZES['space.3'] }}>
            {waiting && <Waiting />}
            {!waiting && history?.commits.length === 0 && <Text color="muted">{t('history.empty')}</Text>}
            {problem !== '' && (
              <>
                <Text color="need" accessibilityLiveRegion="polite">
                  {problem}
                </Text>
                <Button label={t('files.retry')} onPress={() => setTurn(turn + 1)} />
              </>
            )}
            {!waiting && problem === '' && history?.hasMore && (
              <Button label={t('history.more')} onPress={() => setLimit(limit + PAGE)} />
            )}
          </View>
        }
      />
    </Screen>
  )
}

function Commit({
  commit,
  first,
  now,
  open,
  copied,
  onPress,
  onCopy,
}: {
  commit: GitCommit
  first: boolean
  now: number
  open: boolean
  copied: boolean
  onPress(): void
  onCopy(): void
}) {
  const colors = useColors()
  const refs = commit.refs.filter((r) => r.kind !== 'head').map((r) => r.name)
  const body = commit.message.trim().split('\n').slice(1).join('\n').trim()
  return (
    <View style={{ borderTopWidth: first ? 0 : 1, borderTopColor: colors.lineSubtle }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={[commit.subject, commit.shortId, ago(t, commit.time, now), ...refs].join(', ')}
        onPress={onPress}
        style={({ pressed }) => [
          { minHeight: 64, paddingVertical: SIZES['space.3'], paddingHorizontal: EDGE, gap: SIZES['space.1'] },
          { justifyContent: 'center' },
          pressed && { backgroundColor: colors.control },
        ]}
      >
        <Text color="strong" {...(open ? {} : { numberOfLines: 2 })}>
          {commit.subject}
        </Text>
        <Text kind="location" color="muted">
          <Text kind="location" color="muted" style={{ fontFamily: mono }}>
            {commit.shortId}
          </Text>
          {` · ${ago(t, commit.time, now)}`}
          {refs.length > 0 && (
            <Text kind="location" color="accentText">
              {` · ${refs.join(', ')}`}
            </Text>
          )}
        </Text>
      </Pressable>
      {open && (
        <View style={{ paddingHorizontal: EDGE, paddingBottom: SIZES['space.3'], gap: SIZES['space.3'] }}>
          {body !== '' && (
            <Text kind="support" selectable>
              {body}
            </Text>
          )}
          <Text kind="location" color="muted" selectable style={{ fontFamily: mono }}>
            {commit.id}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.3'] }}>
            <Button label={t('history.copy')} onPress={onCopy} />
            {copied && (
              <Text kind="support" color="muted" accessibilityLiveRegion="polite">
                {t('history.copied')}
              </Text>
            )}
          </View>
        </View>
      )}
    </View>
  )
}
