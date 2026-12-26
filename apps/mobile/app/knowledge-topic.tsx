import { KnowledgeTopicKind, KnowledgeTopicName, type KnowledgeTopicView } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { Check, Choice, Field } from '../src/ui/field'
import { ConfirmDelete, openTopic, Problem, UnlockCard } from '../src/ui/knowledge-parts'
import { Button, Card, Note, Screen, SectionTitle, Waiting } from '../src/ui/parts'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { useAct, useKnowledge, useKnowledgeApi } from '../src/ui/use-knowledge'

/** Creates a topic or changes its settings. Without topic, it creates a new one. */
export default function KnowledgeTopicForm() {
  const { topic } = useLocalSearchParams<{ topic?: string }>()
  return topic ? <Settings id={topic} /> : <NewTopic />
}

const nameOk = (name: string) => KnowledgeTopicName.safeParse(name).success

function NameField({ value, onChange }: { value: string; onChange(v: string): void }) {
  return (
    <>
      <Field
        label={t('knowledge.topic.name')}
        placeholder={t('knowledge.topic.namePlaceholder')}
        value={value}
        onChangeText={onChange}
      />
      {value.trim() !== '' && !nameOk(value) && <Problem>{t('knowledge.topic.badName')}</Problem>}
    </>
  )
}

function NewTopic() {
  const api = useKnowledgeApi()
  const connected = useConnection().phase.kind === 'connected'
  const [name, setName] = useState('')
  const [kind, setKind] = useState<KnowledgeTopicKind>('dev')
  const { busy, problem, run } = useAct('knowledge.topic.sameName')
  const make = () =>
    run(async () => {
      if (!api) return
      const { id } = await api.createTopic({ name, kind })
      router.back()
      openTopic(id)
    })
  return (
    <Screen sheet linked title={t('knowledge.topic.new')}>
      <View style={{ gap: SIZES['space.3'] }}>
        <NameField value={name} onChange={setName} />
        <SectionTitle>{t('knowledge.topic.kind')}</SectionTitle>
        <Card>
          <View accessibilityRole="radiogroup">
            {KnowledgeTopicKind.options.map((k, i) => (
              <Choice
                key={k}
                first={i === 0}
                label={t(`knowledge.kind.${k}`)}
                help={t(k === 'work' ? 'knowledge.topic.startsOff' : 'knowledge.topic.startsOn')}
                on={kind === k}
                onPress={() => setKind(k)}
              />
            ))}
          </View>
        </Card>
        <Problem>{problem}</Problem>
        <Button
          kind="primary"
          label={t('knowledge.topic.make')}
          busy={busy}
          disabled={!connected || !nameOk(name)}
          onPress={make}
        />
      </View>
    </Screen>
  )
}

function Settings({ id }: { id: string }) {
  const { data, problem, reload } = useKnowledge('all', (k) => k.snapshot())
  const topic = data?.topics.find((x) => x.id === id)
  if (topic) return <Form topic={topic} />
  return (
    <Screen sheet linked title={t('knowledge.topic.settings')}>
      {data ? (
        <Note>{t('knowledge.error.notFound')}</Note>
      ) : problem ? (
        <Note action={<Button label={t('knowledge.reload')} onPress={reload} />}>{problem}</Note>
      ) : (
        <Waiting />
      )}
    </Screen>
  )
}

/** Name, sending to AI, and deleting. All need the admin lock open. */
function Form({ topic }: { topic: KnowledgeTopicView }) {
  const api = useKnowledgeApi()
  const connected = useConnection().phase.kind === 'connected'
  const [name, setName] = useState(topic.name)
  const [ai, setAi] = useState(topic.ai)
  const [agreed, setAgreed] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const act = useAct('knowledge.topic.sameName')
  const turningOn = ai && !topic.ai
  const renamed = name.trim() !== topic.name
  const ok = (renamed || ai !== topic.ai) && nameOk(name) && (!turningOn || agreed)
  const save = () =>
    act.admin(async (token) => {
      await api?.updateTopic(token, topic.id, { ...(renamed ? { name } : {}), ...(ai === topic.ai ? {} : { ai }) })
      router.back()
    })
  const remove = () =>
    act.admin(async (token) => {
      await api?.removeTopic(token, topic.id)
      router.dismissTo('/knowledge')
    })
  return (
    <Screen sheet linked title={t('knowledge.topic.settings')} subtitle={topic.name}>
      <View style={{ gap: SIZES['space.4'] }}>
        {act.locked ? (
          <UnlockCard act={act} />
        ) : deleting ? (
          <ConfirmDelete
            title={t('knowledge.topic.delete')}
            name={topic.name}
            note={t('knowledge.topic.deleteNote', { n: topic.sources })}
            busy={act.busy}
            onDelete={remove}
            onCancel={() => setDeleting(false)}
          />
        ) : (
          <>
            <NameField value={name} onChange={setName} />
            <Card>
              <Check
                first
                label={t('knowledge.ai.allow')}
                help={t('knowledge.ai.allowHint')}
                on={ai}
                onPress={() => {
                  setAi(!ai)
                  setAgreed(false)
                }}
              />
              {turningOn && (
                <Check
                  label={t(topic.kind === 'work' ? 'knowledge.ai.agreeWork' : 'knowledge.ai.agree')}
                  on={agreed}
                  onPress={() => setAgreed(!agreed)}
                />
              )}
            </Card>
            {!ai && topic.ai && <Problem>{t('knowledge.ai.already')}</Problem>}
            <Text kind="support" color="muted">
              {t('knowledge.ai.limit')}
            </Text>
            <Button
              kind="primary"
              label={t('knowledge.save')}
              busy={act.busy}
              disabled={!connected || !ok}
              onPress={save}
            />
            <Button label={t('knowledge.topic.delete')} disabled={!connected} onPress={() => setDeleting(true)} />
          </>
        )}
        <Problem>{act.problem}</Problem>
      </View>
    </Screen>
  )
}
