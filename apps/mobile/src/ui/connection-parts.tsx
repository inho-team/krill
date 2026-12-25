import type { Connection } from '@pitter/protocol'
import { router } from 'expo-router'
import { View } from 'react-native'
import { t } from '../i18n'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

/**
 * 서버에 붙는 화면을 연다. fresh면 열린 터미널이 있어도 새로 연다. again이면 끝난 터미널 화면에서 부른 것이라
 * 새 터미널이 그 자리에 열린다.
 */
export const openServer = (id: string, { fresh = false, again = false } = {}) =>
  router.push({
    pathname: '/connect-server',
    params: { id, ...(fresh ? { fresh: '1' } : {}), ...(again ? { again: '1' } : {}) },
  })

/** 운영 서버 표시. */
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

/** 이름과 색, 운영 표시. */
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
