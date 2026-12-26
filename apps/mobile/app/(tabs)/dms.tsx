import { router } from 'expo-router'
import { useLayoutEffect } from 'react'
import { Pressable, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAsks, useConnection, useRooms } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { dmSections } from '../../src/state/dms'
import { gate } from '../../src/state/press'
import { askKey } from '../../src/state/talk'
import { botsView, type BotRow, type BotSection } from '../../src/state/views'
import { assistantName } from '../../src/ui/names'
import { useColumns } from '../../src/ui/columns'
import { BotLine } from '../../src/ui/bot-line'
import { JumpButton, Note, Screen, SectionTitle, SettingsButton, Waiting } from '../../src/ui/parts'
import { Text, useColors } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { useNow } from '../../src/ui/use-now'

const titleOf = (s: BotSection) =>
  s.kind === 'team' ? (s.name ?? '') : t(s.kind === 'loose' ? 'bots.loose' : 'bots.teamless')

export default function Dms() {
  const { lists } = useConnection()
  const asks = useAsks() ?? []
  const now = useNow()
  const view = botsView(lists)
  const sections = dmSections(view.sections, useRooms().data)
  // 한 Bot이 여러 팀에 있으면 처음 나온 줄만 펼친다.
  const shown = new Set<string>()
  const asksOf = (r: BotRow) => {
    if (r.status !== 'need' || !r.session) return undefined
    const { hostId, sessionId } = r.session
    if (shown.has(`${hostId}/${sessionId}`)) return undefined
    shown.add(`${hostId}/${sessionId}`)
    return asks.filter((a) => a.hostId === hostId && a.sessionId === sessionId)
  }
  // 앞 답이 사라지면 아래 줄의 단추가 그 자리로 올라온다. 그 직후의 누름은 받지 않는다.
  const layout = [view.needs, ...asks.map((a) => `${askKey(a)}/${a.item.revision}`)].join(' ')
  useLayoutEffect(() => gate.changed(), [layout])
  return (
    <Screen
      brand
      title={t('tab.dms')}
      linked={!!lists.teams}
      action={
        <>
          {asks.length > 0 && <NeedButton count={view.needs} />}
          <JumpButton on />
          <SettingsButton on />
        </>
      }
      footer={lists.teams && <ComposeBar />}
    >
      {!lists.teams ? (
        <Waiting />
      ) : (
        <>
          {view.assistant && (
            <BotLine row={{ ...view.assistant, name: assistantName(lists) }} now={now} asks={asksOf(view.assistant)} />
          )}
          {sections.length === 0 && <Note title={t('bots.emptyTitle')}>{t('bots.emptyHelp')}</Note>}
          {sections.map((s) => [
            <SectionTitle key={`${s.key}-title`}>{titleOf(s)}</SectionTitle>,
            ...s.rows.map((r) => <BotLine key={r.key} row={r} now={now} asks={asksOf(r)} dm />),
          ])}
        </>
      )}
    </Screen>
  )
}

/** 누르면 한 건씩 차례로 답한다. */
function NeedButton({ count }: { count: number }) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push('/answer')}
      style={({ pressed }) => ({
        minHeight: SIZES['size.touch'],
        justifyContent: 'center',
        paddingHorizontal: SIZES['space.3'],
        borderRadius: SIZES['radius.control'],
        backgroundColor: pressed ? colors.control : colors.needBg,
      })}
    >
      <Text kind="section" color="need" maxFontSizeMultiplier={1.5}>
        {t('bots.answerN', { n: count })}
      </Text>
    </Pressable>
  )
}

/** 첫 화면의 한 줄 입력칸. 누르면 누구에게 어디서 맡길지 함께 쓴다. */
function ComposeBar() {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const edge = SIZES['space.4']
  // 하단 탭이 없으면 홈 표시줄을 스스로 피한다.
  const bottom = useColumns() === 'one' ? 0 : insets.bottom
  return (
    <View
      style={{
        paddingTop: SIZES['space.2'],
        paddingBottom: Math.max(bottom, SIZES['space.2']),
        paddingLeft: edge + insets.left,
        paddingRight: edge + insets.right,
        borderTopWidth: 1,
        borderTopColor: colors.lineSubtle,
        backgroundColor: colors.raised,
      }}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push('/new')}
        style={({ pressed }) => ({
          minHeight: SIZES['size.touch'],
          justifyContent: 'center',
          paddingHorizontal: SIZES['space.3'],
          borderRadius: SIZES['radius.control'],
          borderWidth: 1,
          borderColor: colors.lineControl,
          backgroundColor: pressed ? colors.control : colors.card,
          width: '100%',
          maxWidth: 760,
          alignSelf: 'center',
        })}
      >
        <Text color="muted">{t('bots.compose')}</Text>
      </Pressable>
    </View>
  )
}
