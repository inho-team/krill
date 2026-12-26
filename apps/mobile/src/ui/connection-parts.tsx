import type { Connection } from '@pitter/protocol'
import { router } from 'expo-router'
import { View } from 'react-native'
import { t } from '../i18n'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

/**
 * Opens the screen that connects to a server. With fresh, opens a new terminal even if one is open. again means it was called from
 * the screen of an ended terminal, and the new terminal opens in its place.
 */
export const openServer = (id: string, { fresh = false, again = false } = {}) =>
  router.push({
    pathname: '/connect-server',
    params: { id, ...(fresh ? { fresh: '1' } : {}), ...(again ? { again: '1' } : {}) },
  })

/** The production server mark. */
export function ProductionMark() {
  const colors = useColors()
  return (
    <View
      style={{
        paddingHorizontal: SIZES['space.2'],
        borderRadius: SIZES['radius.control'],
        borderWidth: 1,
        borderColor: colors.need,
      }}
    >
      <Text kind="caption" color="need">
        {t('ssh.productionShort')}
      </Text>
    </View>
  )
}

/** The name, color and production mark. */
export function ServerName({ c }: { c: Connection }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SIZES['space.2'] }}>
      <Text kind="row-title" color="strong">
        {c.name}
      </Text>
      {c.color && <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: c.color }} />}
      {c.production && <ProductionMark />}
    </View>
  )
}
