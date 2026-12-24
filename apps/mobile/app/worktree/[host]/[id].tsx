import { useLocalSearchParams } from 'expo-router'
import { useConnection } from '../../../src/connection/provider'
import { t } from '../../../src/i18n'
import { findWorktree, spacesView, type BotRow, sessionStatus } from '../../../src/state/views'
import { BotLine, Card, Note, Row, Screen, SectionTitle } from '../../../src/ui/parts'
import { Text } from '../../../src/ui/theme'
import { useNow } from '../../../src/ui/use-now'

export default function Worktree() {
  const { host, id } = useLocalSearchParams<{ host: string; id: string }>()
  const { lists } = useConnection()
  const now = useNow()
  const found = findWorktree(lists, host, id)
  if (!found)
    return (
      <Screen back linked title="">
        <Note>{t('detail.worktreeGone')}</Note>
      </Screen>
    )
  const space = spacesView(lists).find((s) => s.host.id === host)
  const w = space?.repos.flatMap((r) => r.worktrees).find((x) => x.id === id)
  const rows: BotRow[] = (w?.sessions ?? []).map((s) => ({
    key: s.sessionId,
    name: s.title || s.agent,
    lead: false,
    status: sessionStatus(lists, s),
    ...(s.lastMessage ? { text: s.lastMessage } : {}),
    at: s.updatedAt,
    session: { hostId: host, sessionId: s.sessionId },
  }))
  const terminals = found.worktree.terminals
  return (
    <Screen back linked title={found.worktree.displayName || found.worktree.branch}>
      <Text kind="location" color="muted">
        {[space?.host.name, found.repo.name, found.worktree.branch].filter(Boolean).join(' · ')}
      </Text>
      <SectionTitle>{t('detail.sessions')}</SectionTitle>
      {rows.length === 0 && (
        <Text kind="support" color="muted">
          {t('spaces.none')}
        </Text>
      )}
      {rows.map((r) => (
        <BotLine key={r.key} row={r} now={now} />
      ))}
      {terminals.length > 0 && (
        <>
          <SectionTitle>{t('detail.terminals')}</SectionTitle>
          <Card>
            {terminals.map((x, i) => (
              <Row key={x.id} first={i === 0}>
                <Text color="strong" style={{ flex: 1 }}>
                  {x.title}
                </Text>
                {x.ended && (
                  <Text kind="caption" color="muted">
                    {t('detail.ended')}
                  </Text>
                )}
              </Row>
            ))}
          </Card>
        </>
      )}
      <Note>{t('detail.later')}</Note>
    </Screen>
  )
}
