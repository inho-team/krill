import type { KnowledgeAnswer } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { FlatList, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { t } from '../../src/i18n'
import { threadOf } from '../../src/state/knowledge'
import { AskTab } from '../../src/ui/knowledge-ask'
import { SourcesTab } from '../../src/ui/knowledge-sources'
import { Button, Card, EDGE, IconButton, Note, Row, Screen, Waiting } from '../../src/ui/parts'
import { Text } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { useKnowledge } from '../../src/ui/use-knowledge'

const TABS = ['knowledge.tab.ask', 'knowledge.sources', 'knowledge.threads'] as const

export default function KnowledgeTopicScreen() {
  const { topic } = useLocalSearchParams<{ topic: string }>()
  return <Page key={topic} id={topic} />
}

/** One topic. Shows asking, sources and past questions one section at a time. */
function Page({ id }: { id: string }) {
  const snapshot = useKnowledge('all', (k) => k.snapshot())
  const sources = useKnowledge(`sources/${id}`, (k) => k.sources(id))
  const answers = useKnowledge(`answers/${id}`, (k) => k.answers(id))
  const [tab, setTab] = useState<(typeof TABS)[number]>('knowledge.tab.ask')
  const [thread, setThread] = useState<string>()
  const topics = snapshot.data?.topics ?? []
  const topic = topics.find((x) => x.id === id)
  if (!snapshot.data || !topic)
    return (
      <Screen back linked title={t('knowledge.title')}>
        {snapshot.data ? (
          <Note>{t('knowledge.error.notFound')}</Note>
        ) : snapshot.problem ? (
          <Note action={<Button label={t('knowledge.reload')} onPress={snapshot.reload} />}>{snapshot.problem}</Note>
        ) : (
          <Waiting />
        )}
      </Screen>
    )
  const { available } = snapshot.data
  const show = (next: string) => {
    setThread(next)
    setTab('knowledge.tab.ask')
  }
  return (
    <Screen
      back
      fill
      linked
      title={topic.name}
      subtitle={t(topic.ai ? 'knowledge.ai.on' : 'knowledge.ai.off')}
      action={
        <IconButton
          name="settings"
          label={t('knowledge.topic.settings')}
          onPress={() => router.push({ pathname: '/knowledge-topic', params: { topic: id } })}
        />
      }
      below={
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
          {TABS.map((x) => (
            <Button
              key={x}
              label={t(x)}
              kind={x === tab ? 'primary' : 'secondary'}
              selected={x === tab}
              onPress={() => setTab(x)}
            />
          ))}
        </View>
      }
    >
      {tab === 'knowledge.tab.ask' && (
        <AskTab
          available={available}
          topic={topic}
          sources={sources.data}
          answers={answers}
          thread={thread}
          onThread={setThread}
        />
      )}
      {tab === 'knowledge.sources' && (
        <SourcesTab
          available={available}
          topic={topic}
          topics={topics}
          sources={sources.data}
          problem={sources.problem}
        />
      )}
      {tab === 'knowledge.threads' && <Threads answers={answers.data} onPick={show} />}
    </Screen>
  )
}

/** Past questions. Shows the first question of each conversation; tapping one continues that conversation. */
function Threads({ answers, onPick }: { answers: KnowledgeAnswer[] | undefined; onPick(id: string): void }) {
  const insets = useSafeAreaInsets()
  return (
    <FlatList
      data={threadOf(answers ?? [], undefined).heads}
      keyExtractor={(a) => a.id}
      contentContainerStyle={{
        gap: SIZES['space.2'],
        paddingLeft: EDGE + insets.left,
        paddingRight: EDGE + insets.right,
        paddingTop: SIZES['space.3'],
        paddingBottom: insets.bottom + SIZES['space.8'],
        width: '100%',
        maxWidth: 760,
        alignSelf: 'center',
      }}
      ListHeaderComponent={<Button label={t('knowledge.newThread')} onPress={() => onPick('new')} />}
      ListEmptyComponent={<Text color="muted">{t(answers ? 'knowledge.noThreads' : 'common.loading')}</Text>}
      renderItem={({ item }) => (
        <Card>
          <Row first onPress={() => onPick(item.id)}>
            <Text color="strong" numberOfLines={3} style={{ flex: 1 }}>
              {item.question}
            </Text>
          </Row>
        </Card>
      )}
    />
  )
}
