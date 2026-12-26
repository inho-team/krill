import { router } from 'expo-router'
import { useLayoutEffect } from 'react'
import { View } from 'react-native'
import { useAsks, useConnection, useRooms } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { dmChoices, dmRoom, dmSections } from '../../src/state/dms'
import { gate } from '../../src/state/press'
import { roomRows } from '../../src/state/rooms'
import { spaceAsks } from '../../src/state/spaces'
import { runAsks } from '../../src/state/workflows'
import { askKey } from '../../src/state/talk'
import { botsView } from '../../src/state/views'
import { isOpen } from '../../src/state/layout'
import { assistantName } from '../../src/ui/names'
import { useGo, useOpened } from '../../src/ui/columns'
import { BotLine } from '../../src/ui/bot-line'
import { SpaceCard } from '../../src/ui/space'
import { Button, Card, Note, Row, Screen, SectionTitle, SettingsButton, StatusLabel, Waiting } from '../../src/ui/parts'
import { Text } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { useNow } from '../../src/ui/use-now'
import { RunCard } from '../../src/ui/workflow'

/** 답을 기다리는 질문과 승인을 모은다. 그 자리에서 답하거나 차례로 답한다. */
export default function Activity() {
  const { lists } = useConnection()
  const rooms = useRooms()
  const asks = useAsks() ?? []
  const now = useNow()
  const go = useGo()
  const opened = useOpened()
  const view = botsView(lists)
  // 한 세션은 한 줄만 보인다.
  const seen = new Set<string>()
  const waiting = [
    ...(view.assistant ? [{ ...view.assistant, name: assistantName(lists) }] : []),
    ...dmSections(view.sections, rooms.data).flatMap((s) => s.rows),
  ].filter((r) => {
    if (r.status !== 'need' || !r.session) return false
    const id = `${r.session.hostId}/${r.session.sessionId}`
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
  const spaces = spaceAsks(lists)
  const runs = runAsks(lists)
  const flowName = (id: string) => lists.workflows?.workflows.find((w) => w.id === id)?.name ?? t('flow.scheduled')
  const channels = [
    ...roomRows(rooms.data)
      .filter((r) => r.waiting)
      .map((r) => ({ id: r.id, name: `# ${r.name}` })),
    ...dmChoices(rooms.data, lists.teams?.members ?? []).map((m) => ({ id: dmRoom(m.id), name: m.name })),
  ]
  // 앞 답이 사라지면 아래 줄의 단추가 그 자리로 올라온다. 그 직후의 누름은 받지 않는다.
  const layout = [waiting.length, ...asks.map((a) => `${askKey(a)}/${a.item.revision}`)].join(' ')
  useLayoutEffect(() => gate.changed(), [layout])
  return (
    <Screen brand title={t('tab.activity')} linked={!!lists.teams} action={<SettingsButton on />}>
      {!lists.teams ? (
        <Waiting />
      ) : (
        <>
          {waiting.length === 0 && channels.length === 0 && spaces.length === 0 && runs.length === 0 && (
            <Note title={t('activity.empty')}>{t('activity.emptyHelp')}</Note>
          )}
          {asks.length > 1 && (
            <View style={{ marginBottom: SIZES['space.3'] }}>
              <Button label={t('activity.inOrder')} onPress={() => gate.tap() && router.push('/answer')} />
            </View>
          )}
          {waiting.map((r) => (
            <BotLine
              key={r.key}
              row={r}
              now={now}
              asks={asks.filter((a) => a.hostId === r.session?.hostId && a.sessionId === r.session.sessionId)}
            />
          ))}
          {spaces.length > 0 && (
            <>
              <SectionTitle>{t('activity.browser')}</SectionTitle>
              <SpaceCard spaces={spaces} />
            </>
          )}
          {runs.length > 0 && (
            <>
              <SectionTitle>{t('activity.workflows')}</SectionTitle>
              <RunCard runs={runs} now={now} name={(r) => flowName(r.workflowId)} />
            </>
          )}
          {channels.length > 0 && (
            <>
              <SectionTitle>{t('activity.rooms')}</SectionTitle>
              <Card>
                {channels.map((r, i) => (
                  <Row
                    key={r.id}
                    first={i === 0}
                    on={isOpen(opened, 'room/[id]', { id: r.id })}
                    label={`${r.name}, ${t('home.waiting')}`}
                    onPress={() => go({ pathname: '/room/[id]', params: { id: r.id } })}
                  >
                    <Text kind="row-title" color="strong" style={{ flex: 1 }} numberOfLines={1}>
                      {r.name}
                    </Text>
                    <StatusLabel status="need" text={t('home.waiting')} />
                  </Row>
                ))}
              </Card>
            </>
          )}
        </>
      )}
    </Screen>
  )
}
