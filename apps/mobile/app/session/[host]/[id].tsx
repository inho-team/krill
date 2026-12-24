import { useLocalSearchParams } from 'expo-router'
import { useConnection } from '../../../src/connection/provider'
import { t } from '../../../src/i18n'
import { findSession, findWorktree, sessionStatus } from '../../../src/state/views'
import { Card, Fact, Note, Screen, SectionTitle, StatusLabel } from '../../../src/ui/parts'
import { Text } from '../../../src/ui/theme'

export default function Session() {
  const { host, id } = useLocalSearchParams<{ host: string; id: string }>()
  const { lists } = useConnection()
  const s = findSession(lists, { hostId: host, sessionId: id })
  if (!s)
    return (
      <Screen back linked title="">
        <Note>{t('detail.gone')}</Note>
      </Screen>
    )
  const bot = lists.teams?.members.find((m) => m.session?.hostId === host && m.session.sessionId === id)
  const facts = [
    [t('detail.host'), lists.hosts?.find((h) => h.id === host)?.name],
    [t('detail.worktree'), findWorktree(lists, host, s.worktreeId)?.worktree.displayName],
    [t('detail.engine'), [s.agent, s.model].filter(Boolean).join(' · ')],
  ].filter((f): f is [string, string] => !!f[1])
  return (
    <Screen
      back
      linked
      title={bot?.name ?? (s.title || s.agent)}
      action={<StatusLabel status={sessionStatus(lists, s)} />}
    >
      {bot && s.title !== '' && <Text color="strong">{s.title}</Text>}
      {s.lastMessage && (
        <>
          <SectionTitle>{t('detail.last')}</SectionTitle>
          <Text selectable>{s.lastMessage}</Text>
        </>
      )}
      <Card style={{ marginTop: 24 }}>
        {facts.map(([name, value], i) => (
          <Fact key={name} first={i === 0} name={name} value={value} />
        ))}
      </Card>
      <Note>{t('detail.later')}</Note>
    </Screen>
  )
}
