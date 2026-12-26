import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { useConnection } from '../../src/connection/provider'
import { ago, t, serverText } from '../../src/i18n'
import { isLive, RUN_SHAPE, runView, stepLines } from '../../src/state/workflows'
import { Markdown } from '../../src/ui/markdown'
import {
  Button,
  Card,
  Note,
  openSession,
  openTicket,
  Screen,
  SectionTitle,
  StatusLabel,
  Waiting,
} from '../../src/ui/parts'
import { Text } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { useNow } from '../../src/ui/use-now'
import { Problem, RunAsk, runStatus, Steps, triggerText, useWorkflows, workflowHref } from '../../src/ui/workflow'

/** One run. Answer the question it waits on, and see how far it got and the answer from each step. */
export default function RunScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { lists } = useConnection()
  const now = useNow()
  const { act, busy, problem, off } = useWorkflows()
  const [stopping, setStopping] = useState(false)
  const view = runView(lists, id)
  if (!view)
    return (
      <Screen back linked title={t('flow.title')}>
        {lists.workflows ? <Note>{t('flow.runGone')}</Note> : <Waiting />}
      </Screen>
    )
  const { run, workflow: w, ticket } = view
  const live = isLive(run)
  const title = (nodeId: string) => w?.nodes.find((n) => n.id === nodeId)?.title ?? ''
  return (
    <Screen
      back
      linked
      title={`${w?.name ?? t('flow.scheduled')} #${run.number}`}
      subtitle={`${triggerText(run.trigger)} · ${ago(t, run.startedAt, now)}`}
    >
      <View style={{ gap: SIZES['space.3'], marginTop: SIZES['space.2'] }}>
        <StatusLabel status={RUN_SHAPE[run.status]} text={runStatus(run)} />
        {!!run.error && (
          <Text color="need" selectable>
            {serverText(run.error)}
          </Text>
        )}
        {run.need && live && (
          <RunAsk need={run.need} off={off} onPick={(o) => void act((api) => api.decide(run.id, o))} />
        )}
        <Problem>{problem}</Problem>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
          {ticket && <Button label={`${ticket.key} · ${ticket.title}`} onPress={() => openTicket(ticket.id)} />}
          {w && <Button label={t('flow.open')} onPress={() => router.push(workflowHref(w.id))} />}
          {live && !stopping && <Button label={t('flow.cancel')} disabled={off} onPress={() => setStopping(true)} />}
        </View>
        {live && stopping && (
          <Card style={{ padding: SIZES['space.4'], gap: SIZES['space.3'] }}>
            <Text kind="row-title" color="strong" accessibilityRole="header">
              {t('flow.cancelTitle')}
            </Text>
            <Text kind="support" color="body">
              {t('flow.cancelBody')}
            </Text>
            <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
              <View style={{ flex: 1 }}>
                <Button label={t('flow.keep')} onPress={() => setStopping(false)} />
              </View>
              <View style={{ flex: 1 }}>
                <Button
                  kind="danger"
                  label={t('flow.cancel')}
                  busy={busy}
                  disabled={off}
                  onPress={() => void act((api) => api.cancel(run.id))}
                />
              </View>
            </View>
          </Card>
        )}
      </View>
      {w && (
        <>
          <SectionTitle>{t('flow.steps')}</SectionTitle>
          <Steps
            steps={stepLines(w, run)}
            next={(from) => w.edges.filter((e) => e.from === from).map((e) => ({ label: e.label, title: title(e.to) }))}
          />
        </>
      )}
      {!w &&
        [...new Map(run.sessions?.map((s) => [s.sessionId, s])).values()].map((s) => (
          <View key={s.sessionId} style={{ marginTop: SIZES['space.3'] }}>
            <Button label={t('flow.talk')} onPress={() => openSession(s)} />
          </View>
        ))}
      {run.followUpStop && (
        <Text kind="support" color="muted" style={{ marginTop: SIZES['space.3'] }}>
          {t(`flow.stop.${run.followUpStop}`)}
        </Text>
      )}
      {!!run.replies?.length && (
        <>
          <SectionTitle>{t('flow.replies')}</SectionTitle>
          {run.replies.map((r, i) => (
            <Card key={i} style={{ padding: SIZES['space.4'], gap: SIZES['space.2'], marginBottom: SIZES['space.2'] }}>
              <Text kind="row-title" color="strong">
                {r.requestedBy ? `${r.requestedBy} → ${r.name}` : r.name}
              </Text>
              {!!r.question && (
                <Text kind="support" color="muted" selectable>
                  {r.question}
                </Text>
              )}
              <Markdown text={r.text} />
            </Card>
          ))}
        </>
      )}
    </Screen>
  )
}
