import { memberLabel } from '@pitter/protocol'
import { router } from 'expo-router'
import { Pressable, View } from 'react-native'
import { ago, t } from '../i18n'
import type { BotRow } from '../state/views'
import { useGo } from './columns'
import { Face, sessionHref, StatusLabel, useSessionOpen } from './parts'
import { Text, useColors, useLargeText } from './theme'
import { SIZES } from './tokens'

const EDGE = SIZES['space.4']

/** Bot이나 세션 한 줄(DESIGN.md bot-row). */
export function BotLine({ row, now }: { row: BotRow; now: number }) {
  const colors = useColors()
  const large = useLargeText()
  const need = row.status === 'need'
  const where = [row.host, row.branch].filter(Boolean).join(' · ')
  const when = row.at === undefined ? undefined : ago(t, row.at, now)
  const text = row.text ?? t('bots.waiting')
  const session = row.session
  const go = useGo()
  const on = useSessionOpen(session)
  const label = [memberLabel(row), row.lead && t('bots.lead'), t(`status.${row.status}`), when, text]
    .concat(row.terminal && need ? t('bots.answerInTerminal') : '', where)
    .filter(Boolean)
    .join(', ')
  const state = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.2'] }}>
      <StatusLabel status={row.status} />
      {when && (
        <Text kind="caption" color="muted">
          {when}
        </Text>
      )}
    </View>
  )
  const open = session
    ? () => go(sessionHref(session))
    : row.memberId
      ? () => router.push({ pathname: '/new', params: { member: row.memberId } })
      : undefined
  return (
    <Pressable
      accessibilityRole={open ? 'button' : 'text'}
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      disabled={!open}
      onPress={open}
      style={({ pressed }) => ({
        minHeight: SIZES['size.row.bot'],
        marginHorizontal: -EDGE,
        paddingHorizontal: EDGE,
        paddingVertical: SIZES['space.3'],
        flexDirection: 'row',
        gap: SIZES['space.3'],
        backgroundColor: pressed || on ? colors.control : need ? colors.needBg : undefined,
      })}
    >
      <Face iconId={row.iconId} name={row.name} color={row.color} />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: large ? 'column' : 'row', gap: large ? 2 : SIZES['space.2'] }}>
          <View style={{ flex: large ? undefined : 1, flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
            <Text kind="row-title" color="strong" numberOfLines={large ? 2 : 1} style={{ flexShrink: 1 }}>
              {memberLabel(row)}
            </Text>
            {row.lead && (
              <Text kind="caption" color="muted">
                {t('bots.lead')}
              </Text>
            )}
          </View>
          {state}
        </View>
        <Text kind="support" color={need ? 'strong' : 'body'} numberOfLines={need ? 4 : 2}>
          {text}
        </Text>
        {need && row.terminal && (
          <Text kind="support" color="need">
            {t('bots.answerInTerminal')}
          </Text>
        )}
        {where !== '' && (
          <Text kind="location" color="muted" numberOfLines={large ? 3 : 1}>
            {where}
          </Text>
        )}
      </View>
    </Pressable>
  )
}
