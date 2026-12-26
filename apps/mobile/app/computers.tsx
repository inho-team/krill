import type { HostSummary } from '@pitter/protocol'
import { router } from 'expo-router'
import { View } from 'react-native'
import { useConnection } from '../src/connection/provider'
import { t, serverText } from '../src/i18n'
import { Icon } from '../src/ui/icons'
import { Card, Note, Row, Screen, StatusLabel, Waiting } from '../src/ui/parts'
import { Text, useColors, useLargeText } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { canWatchScreen } from '../src/state/screen'

const SHAPE = { connected: 'done', connecting: 'work', disconnected: 'need' } as const

function Computer({ host }: { host: HostSummary }) {
  const { lists } = useConnection()
  const colors = useColors()
  const large = useLargeText()
  const sessions = (lists.sessions[host.id] ?? []).filter((s) => !s.hidden)
  const count = (status: string) => sessions.filter((s) => s.status === status).length
  const doing = [
    count('working') > 0 && t('host.work', { n: count('working') }),
    count('attention') > 0 && t('host.need', { n: count('attention') }),
  ]
    .filter(Boolean)
    .join(', ')
  const about = host.state === 'connected' ? doing || t('host.resting') : (serverText(host.reason) ?? '')
  const speed = host.state === 'connected' && host.latencyMs !== undefined ? ` · ${Math.round(host.latencyMs)}ms` : ''
  const state = <StatusLabel status={SHAPE[host.state]} text={`${t(`host.${host.state}`)}${speed}`} />
  return (
    <Card>
      <Row first label={[host.name, t(`host.${host.state}`), about].filter(Boolean).join(', ')}>
        {!large && <Icon name="computer" color={colors.muted} />}
        <View style={{ flex: 1, gap: 2 }}>
          <Text kind="row-title" color="strong">
            {host.name}
          </Text>
          {about !== '' && (
            <Text kind="caption" color="muted">
              {about}
            </Text>
          )}
          {large && state}
        </View>
        {!large && state}
      </Row>
      {canWatchScreen(host) && (
        <Row
          label={t('screen.open')}
          onPress={() => router.push({ pathname: '/screen/[host]', params: { host: host.id } })}
        >
          <Text color="strong" style={{ flex: 1 }}>
            {t('screen.open')}
          </Text>
        </Row>
      )}
      {host.state === 'connected' && (
        <Row
          label={t('device.open')}
          onPress={() => router.push({ pathname: '/devices/[host]', params: { host: host.id } })}
        >
          <Text color="strong" style={{ flex: 1 }}>
            {t('device.open')}
          </Text>
        </Row>
      )}
    </Card>
  )
}

export default function Computers() {
  const { lists } = useConnection()
  return (
    <Screen back title={t('tab.computers')} linked={!!lists.hosts}>
      {!lists.hosts ? (
        <Waiting />
      ) : (
        <View style={{ gap: SIZES['space.3'] }}>
          {lists.hosts.length === 0 && <Note>{t('hosts.empty')}</Note>}
          {lists.hosts.map((h) => (
            <Computer key={h.id} host={h} />
          ))}
        </View>
      )}
    </Screen>
  )
}
