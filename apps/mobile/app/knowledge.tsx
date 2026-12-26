import { router } from 'expo-router'
import { View } from 'react-native'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { topicMeta } from '../src/state/knowledge'
import { openTopic, Problem } from '../src/ui/knowledge-parts'
import { Button, Card, Note, Row, Screen, Waiting } from '../src/ui/parts'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { useAct, useKnowledge, useKnowledgeApi } from '../src/ui/use-knowledge'

/** The list of knowledge topics. */
export default function KnowledgeTopics() {
  const api = useKnowledgeApi()
  const connected = useConnection().phase.kind === 'connected'
  const { data, problem, reload } = useKnowledge('all', (k) => k.snapshot())
  const act = useAct()
  const add = (
    <Button
      kind="primary"
      label={t('knowledge.topic.new')}
      disabled={!connected}
      onPress={() => router.push('/knowledge-topic')}
    />
  )
  const head = { back: true, linked: true, title: t('knowledge.title') }
  if (!data)
    return (
      <Screen {...head}>
        {problem ? (
          <Note action={<Button label={t('knowledge.reload')} disabled={!connected} onPress={reload} />}>
            {problem}
          </Note>
        ) : (
          <Waiting />
        )}
      </Screen>
    )
  const { topics, available, broken } = data
  return (
    <Screen {...head}>
      <View style={{ gap: SIZES['space.4'], paddingTop: SIZES['space.2'] }}>
        <Problem>{problem}</Problem>
        {!available && <Problem>{t('knowledge.error.unavailable')}</Problem>}
        {broken > 0 && <Problem>{t('knowledge.broken', { n: broken })}</Problem>}
        {topics.length === 0 ? (
          <Note title={t('knowledge.first')} action={add}>
            {t('knowledge.firstHint')}
          </Note>
        ) : (
          <>
            <Card>
              {topics.map((topic, i) => (
                <Row
                  key={topic.id}
                  first={i === 0}
                  label={`${topic.name}, ${topicMeta(t, topic)}`}
                  onPress={() => openTopic(topic.id)}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text kind="row-title" color="strong">
                      {topic.name}
                    </Text>
                    <Text kind="support" color="muted">
                      {topicMeta(t, topic)}
                    </Text>
                  </View>
                </Row>
              ))}
            </Card>
            {add}
          </>
        )}
        <View style={{ gap: SIZES['space.2'], paddingTop: SIZES['space.4'] }}>
          <Text kind="support" color="muted">
            {t('knowledge.folder.reindexHint')}
          </Text>
          <Button
            label={t('knowledge.folder.reindex')}
            busy={act.busy}
            disabled={!connected || !available}
            onPress={() => act.run(async () => void (await api?.reindex()))}
          />
          <Problem>{act.problem}</Problem>
        </View>
      </View>
    </Screen>
  )
}
