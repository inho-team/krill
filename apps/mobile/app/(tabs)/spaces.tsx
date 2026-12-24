import { router } from 'expo-router'
import { View } from 'react-native'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { spacesView, type SpaceHost, type WorktreeRow } from '../../src/state/views'
import { Icon } from '../../src/ui/icons'
import { Card, Note, Row, Screen, SectionTitle, SettingsButton, StatusLabel, Waiting } from '../../src/ui/parts'
import { Text, useColors, useLargeText } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'

const contents = (w: WorktreeRow) =>
  [
    w.sessions.length > 0 && t('spaces.sessions', { n: w.sessions.length }),
    w.terminals.length > 0 && t('spaces.terminals', { n: w.terminals.length }),
  ]
    .filter(Boolean)
    .join(', ') || t('spaces.none')

function Worktree({ hostId, w }: { hostId: string; w: WorktreeRow }) {
  const colors = useColors()
  const large = useLargeText()
  return (
    <Row
      label={[w.name, contents(w), w.status && t(`status.${w.status}`)].filter(Boolean).join(', ')}
      onPress={() => router.push({ pathname: '/worktree/[host]/[id]', params: { host: hostId, id: w.id } })}
    >
      {!large && <Icon name="branch" size={20} color={colors.muted} />}
      <View style={{ flex: 1, gap: 2 }}>
        <Text kind="location" color="strong" style={{ fontSize: 14, lineHeight: 20 }}>
          {w.name}
        </Text>
        <Text kind="caption" color="muted">
          {contents(w)}
        </Text>
        {large && w.status && <StatusLabel status={w.status} />}
      </View>
      {!large && w.status && <StatusLabel status={w.status} />}
    </Row>
  )
}

function Host({ space }: { space: SpaceHost }) {
  const { host, loading, error, repos } = space
  const note =
    host.state === 'disconnected'
      ? t('spaces.offline')
      : error
        ? t('spaces.error')
        : loading || host.state === 'connecting'
          ? t('common.loading')
          : repos.length === 0
            ? t('spaces.empty')
            : undefined
  return (
    <>
      <SectionTitle>{host.name}</SectionTitle>
      {note && (
        <Text kind="support" color="muted" style={{ marginBottom: SIZES['space.2'] }}>
          {note}
        </Text>
      )}
      <View style={{ gap: SIZES['space.3'] }}>
        {repos.map((r) => (
          <Card key={r.id}>
            <Row first>
              <Text kind="row-title" color="strong" style={{ flex: 1 }}>
                {r.name}
              </Text>
              <Text kind="caption" color="muted">
                {t('spaces.count', { n: r.worktrees.length })}
              </Text>
            </Row>
            {r.worktrees.map((w) => (
              <Worktree key={w.id} hostId={host.id} w={w} />
            ))}
            {r.canAdd && (
              <Row
                label={t('wt.newIn', { repo: r.name })}
                onPress={() => router.push({ pathname: '/new-worktree', params: { host: host.id, repo: r.id } })}
              >
                <Text color="accentText" style={{ flex: 1 }}>
                  {t('wt.new')}
                </Text>
              </Row>
            )}
          </Card>
        ))}
      </View>
    </>
  )
}

export default function Spaces() {
  const { lists } = useConnection()
  return (
    <Screen title={t('tab.spaces')} linked={!!lists.hosts} action={<SettingsButton />}>
      {!lists.hosts ? (
        <Waiting />
      ) : (
        <>
          {lists.hosts.length === 0 && <Note>{t('hosts.empty')}</Note>}
          {spacesView(lists).map((s) => (
            <Host key={s.host.id} space={s} />
          ))}
        </>
      )}
    </Screen>
  )
}
