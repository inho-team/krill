import type { DeviceListResponse, EmulatorDeviceSummary } from '@pitter/protocol'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'
import { devices, RequestFailed } from '../../src/connection/api'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { Button, Card, Row, Screen, SectionTitle, Waiting } from '../../src/ui/parts'
import { Text } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'

/** Picks and opens a simulator or emulator on that computer. */
export default function Devices() {
  const { host } = useLocalSearchParams<{ host: string }>()
  const { session, phase, lists } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? devices(fetch, c, host) : undefined), [c, host])
  const connected = phase.kind === 'connected'
  const [list, setList] = useState<DeviceListResponse>()
  const [problem, setProblem] = useState('')
  const turn = useRef(0)

  const read = useCallback(async () => {
    if (!api || !connected) return
    const mine = ++turn.current
    try {
      const next = await api.list()
      // Drop old replies that arrive late.
      if (mine !== turn.current) return
      setList(next)
      setProblem('')
    } catch (e) {
      if (!(e instanceof RequestFailed)) throw e
      if (mine === turn.current) setProblem(e.detail ?? t('device.listFailed'))
    }
  }, [api, connected])
  useFocusEffect(
    useCallback(() => {
      void read()
    }, [read]),
  )

  const open = (d: EmulatorDeviceSummary) =>
    router.push({ pathname: '/device/[host]/[id]', params: { host, id: d.id, name: d.name } })
  const section = (platform: 'ios' | 'android') => {
    if (!list) return null
    const able = list[platform]
    const mine = list.devices.filter((d) => d.platform === platform)
    if (!able.available && !able.message && mine.length === 0) return null
    return (
      <View style={{ gap: SIZES['space.2'] }}>
        <SectionTitle>{t(`device.${platform}`)}</SectionTitle>
        {!able.available && !!able.message && <Text color="muted">{able.message}</Text>}
        {able.available && mine.length === 0 && <Text color="muted">{t('device.empty')}</Text>}
        {mine.length > 0 && (
          <Card>
            {mine.map((d, i) => (
              <Row key={d.id} first={i === 0} label={d.name} onPress={() => open(d)}>
                <Text color="strong" style={{ flex: 1 }}>
                  {d.name}
                </Text>
                <Text kind="support" color="muted">
                  {t(d.state === 'booted' ? 'device.booted' : 'device.shutdown')}
                </Text>
              </Row>
            ))}
          </Card>
        )}
      </View>
    )
  }
  return (
    <Screen back linked title={t('device.title')} subtitle={lists.hosts?.find((h) => h.id === host)?.name}>
      <View style={{ gap: SIZES['space.6'], paddingTop: SIZES['space.4'] }}>
        {!list && problem === '' && <Waiting />}
        {problem !== '' && (
          <>
            <Text color="need" accessibilityLiveRegion="polite">
              {problem}
            </Text>
            <Button label={t('files.retry')} onPress={() => void read()} />
          </>
        )}
        {section('ios')}
        {section('android')}
      </View>
    </Screen>
  )
}
