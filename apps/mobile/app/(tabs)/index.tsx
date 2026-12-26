import { memberLabel, memberOf } from '@pitter/protocol'
import { router } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { useAsks, useConnection, useRooms } from '../../src/connection/provider'
import { asking, t } from '../../src/i18n'
import { withDm } from '../../src/state/dms'
import { isOpen } from '../../src/state/layout'
import { gate } from '../../src/state/press'
import { roomRows, type RoomRow } from '../../src/state/rooms'
import { needsOf } from '../../src/state/spaces'
import { askTitle } from '../../src/state/talk'
import { botsView, spacesView, whoIs, type BotRow } from '../../src/state/views'
import { isLive, runAsks } from '../../src/state/workflows'
import { useGo, useOpened, useShowTab } from '../../src/ui/columns'
import { useBotDoor } from '../../src/ui/dm'
import { FilterButton, FilterNote } from '../../src/ui/filter'
import { FloatButton, FloatSpace, HeadSearch, HomeMark, MeButton } from '../../src/ui/head'
import { Icon, type IconName } from '../../src/ui/icons'
import { CountBadge, Divider, Group, ListRow } from '../../src/ui/list-row'
import { assistantName } from '../../src/ui/names'
import { Button, EDGE, Face, Screen, Waiting } from '../../src/ui/parts'
import { Text, useColors, useLargeText } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { useNow } from '../../src/ui/use-now'
import { useTodayCount } from '../../src/ui/use-schedule'

const SHOWS = ['all', 'need', 'work'] as const
type Show = (typeof SHOWS)[number]

/** Filters for channels, Bots, and worktrees. */
function useHome(show: Show) {
  const { lists } = useConnection()
  const rooms = useRooms()
  const fits = (need: boolean, work: boolean) => show === 'all' || (show === 'need' ? need : work)

  const view = botsView(lists)
  // 한 Bot이 여러 팀에 있어도 한 줄만 보인다.
  const seen = new Set<string>()
  const people = [
    ...(view.assistant ? [{ row: { ...view.assistant, name: assistantName(lists) }, assistant: true }] : []),
    ...view.sections
      .filter((s) => s.kind !== 'loose')
      .flatMap((s) => s.rows.map((r) => ({ row: withDm(r, rooms.data), assistant: false }))),
  ].filter(({ row }) => {
    const id = row.memberId ?? row.key
    if (seen.has(id) || !fits(row.status === 'need', row.status === 'work')) return false
    seen.add(id)
    return true
  })
  const channels = roomRows(rooms.data).filter((r) => fits(r.waits > 0, r.working))
  const worktrees = spacesView(lists)
    .flatMap((h) => h.repos.flatMap((r) => r.worktrees.map((w) => ({ ...w, hostId: h.host.id, host: h.host.name }))))
    .map((w) => ({ ...w, needs: w.sessions.filter((s) => s.status === 'attention').length }))
    .filter((w) =>
      fits(
        w.needs > 0,
        w.sessions.some((s) => s.status === 'working'),
      ),
    )
  return { channels, people, worktrees }
}

/** Home. Channels, Bots, and worktrees in one list (DESIGN.md channel-row). */
export default function Home() {
  const { lists } = useConnection()
  const [show, setShow] = useState<Show>('all')
  const all = show === 'all'
  const { channels, people, worktrees } = useHome(show)
  const names: Record<Show, string> = { all: t('filter.all'), need: t('status.need'), work: t('status.work') }

  return (
    <Screen
      brand
      mark={<HomeMark />}
      title="Pitter"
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
          <Tiles working={show === 'work'} onWorking={() => setShow(show === 'work' ? 'all' : 'work')} />
          <Divider />
          <AskStrip />
          {!all && <FilterNote name={names[show]} onClear={() => setShow('all')} />}
          {(all || channels.length > 0) && <Channels rows={channels} all={all} />}
          {all && <Divider />}
          {(all || people.length > 0) && (
            <Group title={t('home.dms')}>
              {people.map((p) => (
                <Person key={p.row.memberId ?? p.row.key} {...p} />
              ))}
              {!people.length && <Hint>{t('bots.emptyHelp')}</Hint>}
            </Group>
          )}
          {worktrees.length > 0 && (
            <>
              {all && <Divider />}
              <Group title={t('home.worktrees')}>
                {worktrees.map((w) => (
                  <Worktree key={`${w.hostId}/${w.id}`} row={w} />
                ))}
              </Group>
            </>
          )}
          {!all && !channels.length && !people.length && !worktrees.length && <Hint>{t('home.none')}</Hint>}
          <FloatSpace />
        </>
      )}
    </Screen>
  )
}

/** Horizontal cards on top: running work and frequently used screens. */
function Tiles({ working, onWorking }: { working: boolean; onWorking(): void }) {
  const { lists } = useConnection()
  const go = useGo()
  const today = useTodayCount(useNow())
  const busy = Object.values(lists.sessions)
    .flat()
    .filter((s) => s.status === 'working' && !s.hidden).length
  const todo = (lists.tickets ?? []).filter((x) => x.status === 'todo').length
  const waits = runAsks(lists).length
  const running = (lists.workflows?.runs ?? []).filter(isLive).length
  const count = (n: number) => (n ? t('home.count', { n }) : t('home.none0'))
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginHorizontal: -EDGE, flexGrow: 0 }}
      contentContainerStyle={{ gap: SIZES['space.2'], paddingHorizontal: EDGE }}
    >
      <Tile
        icon="running"
        title={t('status.work')}
        note={count(busy)}
        tone={busy > 0 ? 'work' : 'muted'}
        on={working}
        onPress={onWorking}
      />
      <Tile
        icon="ticket"
        title={t('tab.tickets')}
        note={todo ? t('home.todo', { n: todo }) : t('home.none0')}
        onPress={() => go('/tickets')}
      />
      <Tile
        icon="calendar"
        title={t('cal.title')}
        note={today === undefined ? '' : today ? t('home.today', { n: today }) : t('home.none0')}
        onPress={() => go('/schedule')}
      />
      <Tile
        icon="flow"
        title={t('flow.title')}
        note={waits ? t('home.runsWait', { n: waits }) : count(running)}
        tone={waits ? 'need' : 'muted'}
        onPress={() => go('/workflows')}
      />
    </ScrollView>
  )
}

function Tile({
  icon,
  title,
  note,
  tone = 'muted',
  on,
  onPress,
}: {
  icon: IconName
  title: string
  note: string
  tone?: 'muted' | 'work' | 'need'
  /** Only set on cards that filter the list. */
  on?: boolean
  onPress(): void
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, note].filter(Boolean).join(', ')}
      {...(on === undefined ? {} : { accessibilityState: { selected: on } })}
      onPress={onPress}
      style={({ pressed }) => ({
        minWidth: 108,
        maxWidth: 200,
        paddingHorizontal: SIZES['space.3'],
        paddingVertical: SIZES['space.3'],
        borderRadius: SIZES['radius.tile'],
        borderWidth: 1,
        borderColor: on ? colors.strong : colors.lineSubtle,
        backgroundColor: pressed || on ? colors.control : colors.card,
      })}
    >
      <Icon name={icon} size={23} color={colors.body} />
      <Text kind="section" color="strong" style={{ marginTop: SIZES['space.2'] }}>
        {title}
      </Text>
      <Text kind="meta" color={tone}>
        {note}
      </Text>
    </Pressable>
  )
}

/** Banner for work that needs an answer. Answers in order when the phone can, otherwise opens Activity. */
function AskStrip() {
  const { lists } = useConnection()
  const colors = useColors()
  const large = useLargeText()
  const showTab = useShowTab()
  const asks = useAsks() ?? []
  const needs = needsOf(lists)
  const first = asks[0]
  if (!needs) return null
  const members = lists.teams?.members ?? []
  const who = [...new Map(asks.map((a) => [`${a.hostId}/${a.sessionId}`, a])).values()].map((a) => {
    const { name, assistant } = whoIs(lists, a)
    return { name: assistant ? assistantName(lists) : name, assistant, bot: memberOf(members, a) }
  })
  // A session without a Bot is known only by its title, which does not read as a person in a sentence.
  const named = who.length > 0 && who.every((w) => w.bot || w.assistant)
  const names = who.map((w) => w.name)
  const title = named ? asking(t, names) : t('home.needs', { n: needs })
  return (
    <>
      <View
        style={{
          marginVertical: SIZES['space.1'],
          padding: SIZES['space.3'],
          borderRadius: SIZES['radius.tile'],
          borderWidth: 1,
          borderColor: colors.needLine,
          backgroundColor: colors.needSoft,
          flexDirection: large ? 'column' : 'row',
          alignItems: large ? 'stretch' : 'center',
          gap: SIZES['space.3'],
        }}
      >
        <View
          style={{ flex: large ? undefined : 1, flexDirection: 'row', alignItems: 'center', gap: SIZES['radius.tile'] }}
        >
          {first ? (
            <Face
              name={who[0]!.name}
              iconId={who[0]!.bot?.iconId}
              color={who[0]!.bot?.color}
              assistant={who[0]!.assistant}
              size={36}
              status="need"
              ring={colors.needSoft}
            />
          ) : (
            <Icon name="bell" color={colors.strong} />
          )}
          <View style={{ flex: 1 }}>
            <Text kind="group" color="strong" numberOfLines={2}>
              {title}
            </Text>
            {first && (
              <Text kind="support" color="muted" numberOfLines={1}>
                {askTitle(first.item)}
              </Text>
            )}
          </View>
        </View>
        <Button
          kind="primary"
          label={t(first ? 'ask.title' : 'home.see')}
          onPress={() => gate.tap() && (first ? router.push('/answer') : showTab('activity'))}
        />
      </View>
      <Divider />
    </>
  )
}

/** Channels, plus the row that creates one while nothing is filtered out. */
function Channels({ rows, all }: { rows: RoomRow[]; all: boolean }) {
  const { phase } = useRooms()
  const go = useGo()
  return (
    <Group title={t('home.channels')}>
      {rows.map((r) => (
        <Channel key={r.id} row={r} />
      ))}
      {!rows.length && phase !== 'loading' && (
        <Hint>{t(phase === 'unsupported' ? 'home.unsupported' : 'home.noChannels')}</Hint>
      )}
      {all && phase === 'ready' && <ListRow icon="plus" label={t('room.create')} onPress={() => go('/new-room')} />}
    </Group>
  )
}

/** One channel. Bold with a count when something needs an answer. */
function Channel({ row: r }: { row: RoomRow }) {
  const go = useGo()
  const href = { pathname: '/room/[id]', params: { id: r.id } } as const
  const say = [
    r.name,
    r.waits > 0 && t('home.needN', { n: r.waits }),
    r.working && t('status.work'),
    t('home.people', { n: r.people }),
  ]
  return (
    <ListRow
      icon="hash"
      label={r.name}
      strong={r.waits > 0}
      on={isOpen(useOpened(), 'room/[id]', { id: r.id })}
      onPress={() => go(href)}
      tail={r.waits > 0 && <CountBadge count={r.waits} />}
      say={say.filter(Boolean).join(', ')}
    />
  )
}

/** One worktree. */
function Worktree({ row: w }: { row: ReturnType<typeof useHome>['worktrees'][number] }) {
  const go = useGo()
  const params = { host: w.hostId, id: w.id }
  return (
    <ListRow
      icon="branch"
      label={w.name}
      sub={w.host}
      strong={w.needs > 0}
      on={isOpen(useOpened(), 'worktree/[host]/[id]', params)}
      onPress={() => go({ pathname: '/worktree/[host]/[id]', params })}
      tail={w.needs > 0 && <CountBadge count={w.needs} />}
      say={[w.name, w.host, w.needs > 0 && t('home.needN', { n: w.needs })].filter(Boolean).join(', ')}
    />
  )
}

/** One Bot, with its status on the face, its role, and its last message. */
function Person({ row, assistant }: { row: BotRow; assistant: boolean }) {
  const { open, on } = useBotDoor(row)
  const asks = (useAsks() ?? []).filter(
    (a) => a.hostId === row.session?.hostId && a.sessionId === row.session.sessionId,
  )
  const need = row.status === 'need'
  const doing = need && asks[0] ? askTitle(asks[0].item) : row.text
  return (
    <ListRow
      lead={
        <Face
          iconId={row.iconId}
          name={row.name}
          color={row.color}
          assistant={assistant}
          size={34}
          status={row.status}
        />
      }
      label={memberLabel(row)}
      sub={doing}
      strong={need}
      on={on}
      onPress={open}
      tail={need && <CountBadge count={Math.max(1, asks.length)} />}
      say={[memberLabel(row), t(`status.${row.status}`), doing].filter(Boolean).join(', ')}
    />
  )
}

const Hint = ({ children }: { children: string }) => (
  <Text kind="support" color="muted" style={{ paddingVertical: SIZES['space.2'] }}>
    {children}
  </Text>
)
