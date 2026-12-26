import { memberLabel } from '@pitter/protocol'
import type { PendingAsk } from '@pitter/protocol'
import { router } from 'expo-router'
import { Pressable, View } from 'react-native'
import { ago, t } from '../i18n'
import { gate } from '../state/press'
import { answersInline, askKey } from '../state/talk'
import type { BotRow } from '../state/views'
import { AskCard } from './ask'
import { useGo } from './columns'
import { useDmHref, useDmOpen } from './dm'
import { Button, Face, sessionHref, StatusLabel, useSessionOpen } from './parts'
import { Text, useColors, useLargeText } from './theme'
import { SIZES } from './tokens'

const EDGE = SIZES['space.4']

/** Bot이나 세션 한 줄(DESIGN.md bot-row). */
export function BotLine({
  row,
  now,
  asks,
  dm = false,
}: {
  row: BotRow
  now: number
  asks?: PendingAsk[] | undefined
  /** 누르면 그 Bot과의 DM을 연다. 아니면 줄의 대화를 연다. */
  dm?: boolean
}) {
  const colors = useColors()
  const large = useLargeText()
  const need = row.status === 'need'
  const where = [row.host, row.branch].filter(Boolean).join(' · ')
  const when = row.at === undefined ? undefined : ago(t, row.at, now)
  const text = row.text ?? t('bots.waiting')
  const session = row.session
  const go = useGo()
  const dmHref = useDmHref()(dm ? row.memberId : undefined)
  const sessionOn = useSessionOpen(session)
  const dmOn = useDmOpen(row.memberId)
  const on = dmHref ? dmOn : sessionOn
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
  // DM을 모르는 컴퓨터에서 세션이 없는 Bot을 누르면 그 Bot에게 맡길 일을 쓴다.
  const href = dmHref ?? (session && sessionHref(session))
  const open = href
    ? () => go(href)
    : row.memberId
      ? () => router.push({ pathname: '/new', params: { member: row.memberId } })
      : undefined
  const line = (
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
  if (!asks?.length) return line
  return (
    <View style={{ marginHorizontal: -EDGE, paddingHorizontal: EDGE, backgroundColor: colors.needBg }}>
      {line}
      <View
        style={{
          paddingLeft: large ? 0 : SIZES['size.avatar'] + SIZES['space.3'],
          paddingBottom: EDGE,
          gap: EDGE,
        }}
      >
        {asks.map((a) => (
          <InlineAsk key={askKey(a)} ask={a} />
        ))}
      </View>
    </View>
  )
}

/** 답이 필요한 줄을 펼친 자리. 다 보이지 않는 질문은 시트에서 답한다. */
export function InlineAsk({ ask }: { ask: PendingAsk }) {
  if (answersInline(ask.item)) return <AskCard inline session={ask} item={ask.item} />
  const text = ask.item.approval?.title ?? ask.item.ask?.questions[0]?.text ?? ''
  return (
    <View style={{ gap: SIZES['space.3'] }}>
      <Text color="strong" numberOfLines={4}>
        {text}
      </Text>
      <Button
        label={t('ask.open')}
        onPress={() => gate.tap() && router.push({ pathname: '/answer', params: { first: askKey(ask) } })}
      />
    </View>
  )
}
