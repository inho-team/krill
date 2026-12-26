import { View } from 'react-native'
import { useConnection } from '../src/connection/provider'
import { ago, t } from '../src/i18n'
import { isOpen } from '../src/state/layout'
import { RUN_SHAPE, runAsks, workflowRows } from '../src/state/workflows'
import { useGo, useOpened } from '../src/ui/columns'
import { Button, Card, Note, Row, Screen, SectionTitle, StatusLabel, Waiting } from '../src/ui/parts'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { useNow } from '../src/ui/use-now'
import { RunCard, runStatus, workflowHref } from '../src/ui/workflow'

/** Collects the workflows of teams and Bots. Runs waiting for an answer come first. */
export default function Workflows() {
  const { lists } = useConnection()
  const now = useNow()
  const go = useGo()
  const opened = useOpened()
  const rows = workflowRows(lists)
  const asks = runAsks(lists)
  const nameOf = (id: string) => rows.find((r) => r.workflow.id === id)?.workflow.name ?? t('flow.scheduled')
  const make = <Button label={t('flow.new')} onPress={() => go('/new-workflow')} />
  return (
    <Screen back linked title={t('flow.title')}>
      {!lists.workflows ? (
        <Waiting />
      ) : (
        <>
          {asks.length > 0 && (
            <>
              <SectionTitle>{t('flow.asks')}</SectionTitle>
              <RunCard runs={asks} now={now} name={(r) => nameOf(r.workflowId)} />
              <SectionTitle>{t('flow.all')}</SectionTitle>
            </>
          )}
          {rows.length === 0 ? (
            <Note title={t('flow.empty')} action={make}>
              {t('flow.emptyHelp')}
            </Note>
          ) : (
            <Card>
              {rows.map(({ workflow: w, owner, run }, i) => {
                const about = [owner, t(w.on ? 'flow.on' : 'flow.off'), run && ago(t, run.startedAt, now)]
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <Row
                    key={w.id}
                    first={i === 0}
                    on={isOpen(opened, 'workflow/[id]', { id: w.id })}
                    label={[w.name, about, run && runStatus(run)].filter(Boolean).join(', ')}
                    onPress={() => go(workflowHref(w.id))}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text kind="row-title" color="strong" numberOfLines={2}>
                        {w.name}
                      </Text>
                      <Text kind="caption" color="muted">
                        {about}
                      </Text>
                    </View>
                    {run && <StatusLabel status={RUN_SHAPE[run.status]} text={runStatus(run)} />}
                  </Row>
                )
              })}
            </Card>
          )}
          {rows.length > 0 && <View style={{ marginTop: SIZES['space.4'] }}>{make}</View>}
        </>
      )}
    </Screen>
  )
}
