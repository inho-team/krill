import { router } from 'expo-router'
import { useState } from 'react'
import { Alert, View } from 'react-native'
import { appVersion, useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { AppLockCard } from '../src/ui/app-lock'
import { AwakeCard } from '../src/ui/awake'
import { Button, Card, Fact, Screen } from '../src/ui/parts'
import { PushCard } from '../src/ui/push'
import { SkinCard } from '../src/ui/skin'
import { SIZES } from '../src/ui/tokens'
import { UpdateCheck, UpdateFact } from '../src/ui/update'

export default function Settings() {
  const { session, leave } = useConnection()
  const [busy, setBusy] = useState(false)
  if (session.kind !== 'paired') return null
  const { origin, deviceName } = session.credentials
  const disconnect = async () => {
    setBusy(true)
    const told = await leave()
    if (!told) Alert.alert(t('settings.unpair'), t('settings.unpairOffline'), [{ text: t('settings.ok') }])
  }
  const ask = () =>
    Alert.alert(t('settings.unpairTitle'), t('settings.unpairHelp'), [
      { text: t('settings.cancel'), style: 'cancel' },
      { text: t('settings.unpair'), style: 'destructive', onPress: () => void disconnect() },
    ])
  return (
    <Screen back title={t('common.settings')}>
      <View style={{ gap: SIZES['space.6'], paddingTop: SIZES['space.4'] }}>
        <Card>
          <Fact first name={t('settings.server')} value={origin.replace(/^https:\/\//, '')} />
          <Fact name={t('settings.device')} value={deviceName} />
          <Fact name={t('settings.version')} value={appVersion} />
          <UpdateFact />
        </Card>
        <UpdateCheck />
        <SkinCard />
        <AwakeCard />
        <PushCard />
        <AppLockCard />
        <Button label={t('bot.manage')} onPress={() => router.push('/bots')} />
        <Button label={t('admin.open')} onPress={() => router.push('/admin')} />
        <Button label={t('logs.open')} onPress={() => router.push('/logs')} />
        <Button label={t('settings.unpair')} busy={busy} onPress={ask} />
      </View>
    </Screen>
  )
}
