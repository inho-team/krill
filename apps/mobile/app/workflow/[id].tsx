import { router, useLocalSearchParams } from 'expo-router'
import { View } from 'react-native'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { blockedSteps, ownerName, runsOf, startedRun, stepLines } from '../../src/state/workflows'
import { Check } from '../../src/ui/field'
import { Button, Card, Note, Screen, SectionTitle, Waiting } from '../../src/ui/parts'
import { Text } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { useNow } from '../../src/ui/use-now'
import { editHref, Problem, RunCard, runHref, Steps, useWorkflows } from '../../src/ui/workflow'

/** One workflow. Turn it on or off, run it by hand, and see its steps and past runs. */
export default function WorkflowScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { lists } = useConnection()
  const now = useNow()
  const { act, busy, problem, off } = useWorkflows()
  const w = lists.workflows?.workflows.find((x) => x.id === id)
  if (!w)
    return (
      <Screen back linked title={t('flow.title')}>
        {lists.workflows ? <Note>{t('flow.gone')}</Note> : <Waiting />}
      </Screen>
    )
  const runs = runsOf(lists, id)
  const blocked = blockedSteps(w)
  const title = (nodeId: string) => w.nodes.find((n) => n.id === nodeId)?.title ?? ''
  const start = async () => {
    const before = new Set(runs.map((r) => r.id))
    const after = await act((api) => api.run(id))
    const run = after && startedRun(after.runs, id, before)
    if (run) router.push(runHref(run.id))
  }
  return (
    <Screen back linked title={w.name} subtitle={ownerName(lists, w)}>
      <View style={{ gap: SIZES['space.3'] }}>
        <Card>
          <Check
            first
            label={t('flow.auto')}
            help={t('flow.autoHelp')}
            on={w.on}
            disabled={off || (blocked.length > 0 && !w.on)}
            onPress={() => void act((api) => api.setOn(id, !w.on))}
          />
        </Card>
        {blocked.length > 0 && (
          <Text kind="support" color="need">
            {t('flow.blocked', { names: blocked.join(', ') })}
          </Text>
        )}
        <Button
          kind="primary"
          label={t('flow.run')}
          busy={busy}
          disabled={off || blocked.length > 0}
          onPress={() => void start()}
        />
        <Problem>{problem}</Problem>
      </View>
      <SectionTitle>{t('flow.steps')}</SectionTitle>
      <Steps
        steps={stepLines(w)}
        next={(from) => w.edges.filter((e) => e.from === from).map((e) => ({ label: e.label, title: title(e.to) }))}
      />
      <View style={{ marginTop: SIZES['space.3'] }}>
        <Button label={t('flow.edit')} onPress={() => router.push(editHref(id))} />
      </View>
      <SectionTitle>{t('flow.runs')}</SectionTitle>
      {runs.length ? <RunCard runs={runs} now={now} /> : <Text color="muted">{t('flow.noRuns')}</Text>}
    </Screen>
  )
}
