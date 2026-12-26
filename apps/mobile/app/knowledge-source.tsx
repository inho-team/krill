import type { KnowledgeSource } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Linking, View } from 'react-native'
import { useConnection } from '../src/connection/provider'
import { lang, t } from '../src/i18n'
import { downloadName, findSource, statusText } from '../src/state/knowledge'
import { Check } from '../src/ui/field'
import { ConfirmDelete, Problem, UnlockCard } from '../src/ui/knowledge-parts'
import { Button, Card, Fact, Note, Screen, Waiting } from '../src/ui/parts'
import { shareDownload } from '../src/ui/share-file'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { useAct, useKnowledge, useKnowledgeApi } from '../src/ui/use-knowledge'

/** Details of one source. Sending to AI and deleting need the admin lock open. */
export default function KnowledgeSourceInfo() {
  const { topic, id } = useLocalSearchParams<{ topic: string; id: string }>()
  const { data, problem, reload } = useKnowledge(`info/${topic}/${id}`, async (k) => {
    const [{ topics }, sources] = await Promise.all([k.snapshot(), k.sources(topic)])
    return {
      topicAi: topics.some((x) => x.id === topic && x.ai),
      found: await findSource((x) => k.source(topic, x), sources, id),
    }
  })
  if (data?.found.source)
    return <Info source={data.found.source} old={data.found.state === 'old'} topicAi={data.topicAi} />
  return (
    <Screen sheet linked title={t('knowledge.source.info')}>
      {data ? (
        <Note>{t('knowledge.source.gone')}</Note>
      ) : problem ? (
        <Note action={<Button label={t('knowledge.reload')} onPress={reload} />}>{problem}</Note>
      ) : (
        <Waiting />
      )}
    </Screen>
  )
}

const dateOf = (at: number) => new Date(at).toLocaleDateString(lang, { year: 'numeric', month: 'long', day: 'numeric' })

function Info({ source: s, old, topicAi }: { source: KnowledgeSource; old: boolean; topicAi: boolean }) {
  const api = useKnowledgeApi()
  const connected = useConnection().phase.kind === 'connected'
  const [deleting, setDeleting] = useState(false)
  const [sharing, setSharing] = useState('')
  const act = useAct()
  const share = () =>
    act.run(async () => {
      if (!api) return
      setSharing('')
      setSharing(await shareDownload(await api.link(s.topicId, s.id), downloadName(s)))
    })
  const remove = () =>
    act.admin(async (token) => {
      await api?.remove(token, s.topicId, s.id)
      router.dismissTo({ pathname: '/knowledge/[topic]', params: { topic: s.topicId } })
    })
  return (
    <Screen sheet linked title={t('knowledge.source.info')} subtitle={s.title}>
      <View style={{ gap: SIZES['space.4'] }}>
        {act.locked ? (
          <UnlockCard act={act} />
        ) : deleting ? (
          <ConfirmDelete
            title={t('knowledge.source.delete')}
            name={s.title}
            note={t('knowledge.source.deleteNote')}
            busy={act.busy}
            onDelete={remove}
            onCancel={() => setDeleting(false)}
          />
        ) : (
          <>
            <Card>
              <Fact
                first
                name={t('knowledge.source.kind')}
                value={t(s.kind === 'text' ? 'knowledge.source.kindText' : `knowledge.source.${s.kind}`)}
              />
              <Fact name={t('knowledge.source.added')} value={dateOf(s.addedAt)} />
              <Fact name={t('knowledge.source.status')} value={statusText(t, s)} />
            </Card>
            {old && <Problem>{t('knowledge.source.old')}</Problem>}
            <Card>
              <Check
                first
                label={t('knowledge.ai.send')}
                {...(topicAi ? {} : { help: t('knowledge.ai.topicOff') })}
                on={s.ai}
                disabled={!connected || old || act.busy}
                onPress={() => act.admin(async (token) => void (await api?.setAi(token, s.topicId, s.id, !s.ai)))}
              />
            </Card>
            {topicAi && !s.ai && (
              <Text kind="support" color="muted">
                {`${t('knowledge.ai.already')} ${t('knowledge.ai.limit')}`}
              </Text>
            )}
            {!!s.url && (
              <>
                <Text kind="location" color="muted" selectable>
                  {s.url}
                </Text>
                <Button label={t('knowledge.source.url')} onPress={() => void Linking.openURL(s.url!)} />
              </>
            )}
            {!!s.original && (
              <Button label={t('knowledge.source.download')} busy={act.busy} disabled={!connected} onPress={share} />
            )}
            <Button label={t('knowledge.source.delete')} disabled={!connected} onPress={() => setDeleting(true)} />
          </>
        )}
        <Problem>{act.problem || sharing}</Problem>
      </View>
    </Screen>
  )
}
