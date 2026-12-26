import {
  knowledgeSnippet,
  knowledgeWordIn,
  type KnowledgeHit,
  type KnowledgeSource,
  type KnowledgeTopicView,
} from '@pitter/protocol'
import { router } from 'expo-router'
import { useState } from 'react'
import { FlatList, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { placeText, statusText } from '../state/knowledge'
import { Check, Field } from './field'
import { AiOffNote, openSource, Problem } from './knowledge-parts'
import { useMarkColor } from './markdown'
import { Button, Card, EDGE, Row } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'
import { useAct, useFileAdder, useKnowledgeApi } from './use-knowledge'

/** Shows the status with both a shape and text. */
const MARK = { reading: '◐', ready: '✓', unreadable: '✕' } as const

/** titles are the titles of the sources in the results. */
type Result = { text: string; hits: KnowledgeHit[]; titles: Record<string, string> }

/** The source list and search. While there are results, they take the place of the list. */
export function SourcesTab({
  available,
  topic,
  topics,
  sources,
  problem,
}: {
  available: boolean
  topic: KnowledgeTopicView
  topics: KnowledgeTopicView[]
  sources: KnowledgeSource[] | undefined
  problem: string | undefined
}) {
  const insets = useSafeAreaInsets()
  const [result, setResult] = useState<Result>()
  const rows: (KnowledgeSource | KnowledgeHit)[] = result ? result.hits : (sources ?? [])
  return (
    <FlatList
      data={rows}
      keyExtractor={(x) => ('sourceId' in x ? `${x.sourceId}:${x.start}` : x.id)}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{
        gap: SIZES['space.2'],
        paddingLeft: EDGE + insets.left,
        paddingRight: EDGE + insets.right,
        paddingBottom: insets.bottom + SIZES['space.8'],
        width: '100%',
        maxWidth: 760,
        alignSelf: 'center',
      }}
      ListHeaderComponent={
        <View style={{ gap: SIZES['space.3'], paddingVertical: SIZES['space.3'] }}>
          {!topic.ai && <AiOffNote />}
          <Search topic={topic} result={result} onResult={setResult} />
          {!result && <Adding topicId={topic.id} available={available} />}
          <Problem>{problem}</Problem>
        </View>
      }
      ListEmptyComponent={
        <Text color="muted">{t(result ? 'knowledge.noHits' : sources ? 'knowledge.noSources' : 'common.loading')}</Text>
      }
      renderItem={({ item }) =>
        'sourceId' in item ? (
          <Hit
            hit={item}
            query={result?.text ?? ''}
            title={result?.titles[item.sourceId]}
            topic={item.topicId === topic.id ? undefined : topics.find((x) => x.id === item.topicId)?.name}
          />
        ) : (
          <SourceRow source={item} />
        )
      }
    />
  )
}

function SourceRow({ source: s }: { source: KnowledgeSource }) {
  const off = s.ai ? '' : ` · ${t('knowledge.ai.off')}`
  return (
    <Card>
      <Row first label={`${s.title}, ${statusText(t, s)}${off}`} onPress={() => openSource(s.topicId, s.id)}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text kind="row-title" color="strong">
            {s.title}
          </Text>
          <Text kind="support" color={s.status === 'unreadable' ? 'need' : 'muted'}>
            {`${MARK[s.status]} ${statusText(t, s)}${off}`}
          </Text>
        </View>
      </Row>
    </Card>
  )
}

/** The button to add sources, and the files being uploaded or that could not be added. */
function Adding({ topicId, available }: { topicId: string; available: boolean }) {
  const colors = useColors()
  const { now, notes, clear } = useFileAdder(topicId)
  return (
    <>
      <Button
        kind="primary"
        label={t('knowledge.add')}
        disabled={!available}
        onPress={() => router.push({ pathname: '/knowledge-add', params: { topic: topicId } })}
      />
      {now && (
        <Text kind="support" color="muted" accessibilityLiveRegion="polite">
          {t('knowledge.adding', { at: now.at, total: now.total })}
        </Text>
      )}
      {notes.length > 0 && (
        <View
          accessibilityLiveRegion="polite"
          style={{
            gap: SIZES['space.2'],
            padding: SIZES['space.3'],
            borderRadius: SIZES['radius.card'],
            backgroundColor: colors.needBg,
          }}
        >
          {notes.map((n, i) => (
            <Text key={i} kind="support" color="strong">
              {`${n.name}: ${n.why}`}
            </Text>
          ))}
          <Button label={t('common.close')} onPress={clear} />
        </View>
      )}
    </>
  )
}

/** Search. It does not use AI. */
function Search({
  topic,
  result,
  onResult,
}: {
  topic: KnowledgeTopicView
  result: Result | undefined
  onResult(r: Result | undefined): void
}) {
  const api = useKnowledgeApi()
  const connected = useConnection().phase.kind === 'connected'
  const [text, setText] = useState('')
  const [all, setAll] = useState(false)
  const { busy, problem, run } = useAct()
  const query = text.trim()
  const clear = () => {
    setText('')
    onResult(undefined)
  }
  const search = (everywhere: boolean) => {
    if (!query || !connected) return
    run(async () => {
      if (!api) return
      const hits = await api.search({ text: query, ...(everywhere ? {} : { topicId: topic.id }) })
      const lists = await Promise.all([...new Set(hits.map((h) => h.topicId))].map((id) => api.sources(id)))
      onResult({ text: query, hits, titles: Object.fromEntries(lists.flat().map((s) => [s.id, s.title])) })
    })
  }
  return (
    <>
      <Field
        label={t('knowledge.search')}
        value={text}
        maxLength={200}
        returnKeyType="search"
        autoCapitalize="none"
        onChangeText={(v) => (v ? setText(v) : clear())}
        onSubmitEditing={() => search(all)}
      />
      {!!query && (
        <Button label={t('knowledge.searchGo')} busy={busy} disabled={!connected} onPress={() => search(all)} />
      )}
      <Problem>{problem}</Problem>
      {result && (
        <>
          <Card>
            <Check
              first
              label={t('knowledge.searchAll')}
              on={all}
              disabled={busy || !connected}
              onPress={() => {
                setAll(!all)
                search(!all)
              }}
            />
          </Card>
          <Text kind="section" color="body" accessibilityLiveRegion="polite">
            {t('knowledge.hits', { n: result.hits.length })}
          </Text>
          <Button label={t('knowledge.searchClear')} onPress={clear} />
        </>
      )}
    </>
  )
}

function Hit({
  hit,
  query,
  title,
  topic,
}: {
  hit: KnowledgeHit
  query: string
  title: string | undefined
  /** The name of the other topic, if the result is from one. */
  topic: string | undefined
}) {
  const mark = useMarkColor()
  const word = knowledgeWordIn(hit.text, query)
  const line = knowledgeSnippet(hit.text, word)
  const where = [topic, title, placeText(t, hit)].filter(Boolean).join(' · ')
  // Open the spot of the found word, not the chunk.
  const spot = { ...hit, start: hit.start + word.start, end: hit.start + word.end }
  return (
    <Card>
      <Row
        first
        label={`${where}, ${line.before}${line.word}${line.after}`}
        onPress={() => openSource(hit.topicId, hit.sourceId, spot, false)}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text kind="support" color="muted">
            {where}
          </Text>
          <Text>
            {line.before}
            {!!line.word && (
              <Text color="strong" style={{ backgroundColor: mark, fontWeight: '600' }}>
                {line.word}
              </Text>
            )}
            {line.after}
          </Text>
        </View>
      </Row>
    </Card>
  )
}
