import { memberLabel } from '@pitter/protocol'
import { router } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { useAsks, useConnection, useRooms } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { dmSections } from '../../src/state/dms'
import { askTitle } from '../../src/state/talk'
import { botsView, type BotRow } from '../../src/state/views'
import { useBotDoor } from '../../src/ui/dm'
import { FilterButton, FilterNote } from '../../src/ui/filter'
import { FloatButton, FloatSpace, HeadSearch, MeButton } from '../../src/ui/head'
import { CountBadge, Divider, Group } from '../../src/ui/list-row'
import { assistantName } from '../../src/ui/names'
import { EDGE, Face, Note, Screen, Waiting } from '../../src/ui/parts'
import { Text, useColors, useLargeText } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { useNow } from '../../src/ui/use-now'
import { stamp } from '../../src/ui/when'

const SHOWS = ['all', 'need', 'work'] as const
type Show = (typeof SHOWS)[number]
type Person = { row: BotRow; assistant: boolean }

/** Conversations with Bots: faces on top, last messages below. */
export default function Dms() {
  const { lists } = useConnection()
  const rooms = useRooms()
  const now = useNow()
  const [show, setShow] = useState<Show>('all')
  const view = botsView(lists)
  const sections = dmSections(view.sections, rooms.data)
  // Show a Bot once even when it is on several teams.
  const seen = new Set<string>()
  const people: Person[] = [
    ...(view.assistant ? [{ row: { ...view.assistant, name: assistantName(lists) }, assistant: true }] : []),
    ...sections.filter((s) => s.kind !== 'loose').flatMap((s) => s.rows.map((row) => ({ row, assistant: false }))),
  ].filter(({ row }) => {
    const id = row.memberId ?? row.key
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
  const fits = (r: BotRow) => show === 'all' || r.status === show
  const shown = people.filter((p) => fits(p.row))
  const loose = sections.filter((s) => s.kind === 'loose').flatMap((s) => s.rows.filter(fits))
  const names: Record<Show, string> = { all: t('filter.all'), need: t('status.need'), work: t('status.work') }
  return (
    <Screen
      brand
      title={t('tab.dms')}
      linked={!!lists.teams}
      action={<MeButton />}
      below={
        <HeadSearch>
          <FilterButton ids={SHOWS} names={names} value={show} onChange={setShow} />
        </HeadSearch>
      }
      floating={
        lists.teams && <FloatButton icon="compose" label={t('bots.compose')} onPress={() => router.push('/new')} />
      }
    >
      {!lists.teams ? (
        <Waiting />
      ) : (
        <>
          {show !== 'all' && <FilterNote name={names[show]} onClear={() => setShow('all')} />}
          {show === 'all' && people.length > 0 && (
            <>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginHorizontal: -EDGE, flexGrow: 0 }}
                contentContainerStyle={{ gap: EDGE, paddingHorizontal: EDGE, paddingBottom: SIZES['space.1'] }}
              >
                {people.map((p) => (
                  <Bust key={p.row.key} {...p} />
                ))}
              </ScrollView>
              <Divider />
            </>
          )}
          {!people.length && !loose.length && <Note title={t('bots.emptyTitle')}>{t('bots.emptyHelp')}</Note>}
          {shown.map((p) => (
            <Chat key={p.row.key} {...p} now={now} />
          ))}
          {loose.length > 0 && (
            <>
              {shown.length > 0 && <Divider />}
              <Group title={t('bots.loose')}>
                {loose.map((row) => (
                  <Chat key={row.key} row={row} assistant={false} now={now} />
                ))}
              </Group>
            </>
          )}
          {show !== 'all' && !shown.length && !loose.length && (
            <Text kind="support" color="muted">
              {t('home.none')}
            </Text>
          )}
          <FloatSpace />
        </>
      )}
    </Screen>
  )
}

/** One face in the top row. */
function Bust({ row, assistant }: Person) {
  const { open } = useBotDoor(row)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${row.name}, ${t(`status.${row.status}`)}`}
      disabled={!open}
      onPress={open}
      style={({ pressed }) => ({ width: 64, alignItems: 'center', gap: SIZES['space.2'], opacity: pressed ? 0.7 : 1 })}
    >
      <Face iconId={row.iconId} name={row.name} color={row.color} assistant={assistant} size={56} status={row.status} />
      <Text kind="meta" numberOfLines={1} maxFontSizeMultiplier={1.5}>
        {row.name}
      </Text>
    </Pressable>
  )
}

/** One conversation. Shows up to two lines of the last message. */
function Chat({ row, assistant, now }: Person & { now: number }) {
  const colors = useColors()
  const large = useLargeText()
  const { open, on } = useBotDoor(row)
  const asks = (useAsks() ?? []).filter(
    (a) => a.hostId === row.session?.hostId && a.sessionId === row.session.sessionId,
  )
  const need = row.status === 'need'
  const said = need && asks[0] ? askTitle(asks[0].item) : (row.text ?? t('bots.waiting'))
  const text = need && row.terminal ? `${said} ${t('bots.answerInTerminal')}` : said
  const when = row.at === undefined ? undefined : stamp(row.at, now)
  const tag = assistant ? t('bots.assistant') : row.lead ? t('bots.lead') : undefined
  return (
    <Pressable
      accessibilityRole={open ? 'button' : 'text'}
      accessibilityLabel={[memberLabel(row), tag, t(`status.${row.status}`), when, text].filter(Boolean).join(', ')}
      accessibilityState={{ selected: on }}
      disabled={!open}
      onPress={open}
      style={({ pressed }) => ({
        marginHorizontal: -EDGE,
        paddingHorizontal: EDGE,
        paddingVertical: SIZES['space.3'],
        flexDirection: 'row',
        gap: SIZES['radius.tile'],
        backgroundColor: pressed || on ? colors.control : undefined,
      })}
    >
      <Face iconId={row.iconId} name={row.name} color={row.color} assistant={assistant} size={42} status={row.status} />
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: large ? 'column' : 'row', gap: large ? 0 : SIZES['space.2'] }}>
          <View style={{ flex: large ? undefined : 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text kind={need ? 'name' : 'row-title'} color="strong" numberOfLines={1} style={{ flexShrink: 1 }}>
              {memberLabel(row)}
            </Text>
            {tag && (
              <View style={{ paddingHorizontal: 6, borderRadius: 5, backgroundColor: colors.control }}>
                <Text kind="caption" color="muted">
                  {tag}
                </Text>
              </View>
            )}
          </View>
          {when && (
            <Text kind="meta" color="muted">
              {when}
            </Text>
          )}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: SIZES['space.3'] }}>
          <Text kind="preview" color={need ? 'strong' : 'muted'} numberOfLines={2} style={{ flex: 1 }}>
            {text.replace(/\s+/g, ' ')}
          </Text>
          {need && <CountBadge count={Math.max(1, asks.length)} />}
        </View>
      </View>
    </Pressable>
  )
}
