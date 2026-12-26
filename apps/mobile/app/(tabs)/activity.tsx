import type { PendingAsk } from '@pitter/protocol'
import { router } from 'expo-router'
import { useLayoutEffect, useState, type ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { useAsks, useConnection, useRooms } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { dmChoices, dmRoom, dmSections, dmState } from '../../src/state/dms'
import { plainText } from '../../src/state/markdown'
import { gate } from '../../src/state/press'
import { roomRows } from '../../src/state/rooms'
import { spaceAsks } from '../../src/state/spaces'
import { answersInline, askKey, askTitle } from '../../src/state/talk'
import { botsView, type BotRow } from '../../src/state/views'
import { runAsks } from '../../src/state/workflows'
import { AskCard } from '../../src/ui/ask'
import { useGo } from '../../src/ui/columns'
import { FilterButton, FilterNote } from '../../src/ui/filter'
import { FloatButton, FloatSpace, HeadSearch, MeButton } from '../../src/ui/head'
import { Icon, type IconName } from '../../src/ui/icons'
import { assistantName } from '../../src/ui/names'
import { Button, EDGE, Face, Note, Screen, SectionTitle, sessionHref, Waiting } from '../../src/ui/parts'
import { SpaceCard } from '../../src/ui/space'
import { Text, useColors, useLargeText } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { useNow } from '../../src/ui/use-now'
import { stamp } from '../../src/ui/when'
import { RunCard } from '../../src/ui/workflow'

const SHOWS = ['all', 'ask', 'approval', 'other'] as const
type Show = (typeof SHOWS)[number]

/** 답을 기다리는 질문과 승인을 모은다. 그 자리에서 답하거나 차례로 답한다. */
export default function Activity() {
  const { lists } = useConnection()
  const rooms = useRooms()
  const asks = useAsks() ?? []
  const now = useNow()
  const go = useGo()
  const [show, setShow] = useState<Show>('all')
  const view = botsView(lists)
  const assistant = view.assistant && { ...view.assistant, name: assistantName(lists) }
  // Show each session once.
  const seen = new Set<string>()
  const waiting = [
    ...(assistant ? [assistant] : []),
    ...dmSections(view.sections, rooms.data).flatMap((s) => s.rows),
  ].filter((r) => {
    if (r.status !== 'need' || !r.session) return false
    const id = `${r.session.hostId}/${r.session.sessionId}`
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
  /** One entry per question or approval. `ask` is missing until its content arrives, or when it must be answered in the terminal. */
  const items = waiting
    .flatMap((row): { row: BotRow; ask?: PendingAsk }[] => {
      const mine = asks.filter((a) => a.hostId === row.session?.hostId && a.sessionId === row.session.sessionId)
      return mine.length ? mine.map((ask) => ({ row, ask })) : [{ row }]
    })
    .filter(
      ({ ask }) =>
        show === 'all' || (show === 'approval' ? !!ask?.item.approval : show === 'ask' && !ask?.item.approval),
    )
  const rest = show === 'all' || show === 'other'
  const spaces = rest ? spaceAsks(lists) : []
  const runs = rest ? runAsks(lists) : []
  const flowName = (id: string) => lists.workflows?.workflows.find((w) => w.id === id)?.name ?? t('flow.scheduled')
  const channels = !rest
    ? []
    : [
        ...roomRows(rooms.data)
          .filter((r) => r.waits > 0)
          .map((r) => ({
            id: r.id,
            name: `#${r.name}`,
            icon: 'hash' as const,
            choose: !!r.asked?.choose,
            text: r.asked?.text,
          })),
        ...dmChoices(rooms.data, lists.teams?.members ?? []).map((m) => ({
          id: dmRoom(m.id),
          name: m.name,
          icon: 'dm' as const,
          choose: true,
          text: plainText(dmState(rooms.data, m.id).last?.text ?? ''),
        })),
      ]
  // 앞 답이 사라지면 아래 줄의 단추가 그 자리로 올라온다. 그 직후의 누름은 받지 않는다.
  const layout = [items.length, ...asks.map((a) => `${askKey(a)}/${a.item.revision}`)].join(' ')
  useLayoutEffect(() => gate.changed(), [layout])
  const none = !items.length && !channels.length && !spaces.length && !runs.length
  const names = Object.fromEntries(SHOWS.map((id) => [id, t(`filter.${id}`)])) as Record<Show, string>
  return (
    <Screen
      brand
      title={t('tab.activity')}
      linked={!!lists.teams}
      action={<MeButton />}
      below={
        <HeadSearch>
          <FilterButton ids={SHOWS} names={names} value={show} onChange={setShow} />
        </HeadSearch>
      }
      floating={
        asks.length > 1 && (
          <FloatButton
            label={`${t('activity.inOrder')}, ${asks.length}`}
            text={t('activity.inOrder')}
            count={asks.length}
            onPress={() => gate.tap() && router.push('/answer')}
          />
        )
      }
    >
      {!lists.teams ? (
        <Waiting />
      ) : (
        <>
          {show !== 'all' && <FilterNote name={names[show]} onClear={() => setShow('all')} />}
          {none && <Empty filtered={show !== 'all'} />}
          {items.map(({ row, ask }) => {
            const { session } = row
            const approval = ask?.item.approval
            return (
              <Item
                key={ask ? askKey(ask) : row.key}
                icon={approval ? 'shield' : 'question'}
                kind={t(ask ? (approval ? 'activity.approval' : 'activity.ask') : 'activity.waiting')}
                where={[row.host, row.branch].filter(Boolean).join(', ')}
                when={row.at === undefined ? '' : stamp(row.at, now)}
                name={row.name}
                face={
                  <Face
                    iconId={row.iconId}
                    name={row.name}
                    color={row.color}
                    assistant={!!assistant && row.key === assistant.key}
                    size={38}
                  />
                }
                onPress={() => session && go(sessionHref(session))}
              >
                {ask ? (
                  <InlineAsk ask={ask} />
                ) : (
                  <Text>{[row.text, row.terminal && t('bots.answerInTerminal')].filter(Boolean).join('\n')}</Text>
                )}
              </Item>
            )
          })}
          {channels.map((r) => (
            <Item
              key={r.id}
              icon={r.icon}
              kind={t(r.choose ? 'activity.choose' : 'activity.waiting')}
              where=""
              when=""
              name={r.name}
              face={
                <Face
                  iconId={lists.teams?.members.find((m) => dmRoom(m.id) === r.id)?.iconId}
                  name={r.name.replace('#', '')}
                  color={lists.teams?.members.find((m) => dmRoom(m.id) === r.id)?.color}
                  size={38}
                />
              }
              onPress={() => go({ pathname: '/room/[id]', params: { id: r.id } })}
            >
              <View style={{ gap: SIZES['space.3'] }}>
                {!!r.text && <Text numberOfLines={3}>{r.text}</Text>}
                <Button
                  label={t(r.choose ? 'room.pickFlow' : 'home.see')}
                  onPress={() => go({ pathname: '/room/[id]', params: { id: r.id } })}
                />
              </View>
            </Item>
          ))}
          {spaces.length > 0 && (
            <>
              <SectionTitle>{t('activity.browser')}</SectionTitle>
              <SpaceCard spaces={spaces} />
            </>
          )}
          {runs.length > 0 && (
            <>
              <SectionTitle>{t('activity.workflows')}</SectionTitle>
              <RunCard runs={runs} now={now} name={(r) => flowName(r.workflowId)} />
            </>
          )}
          <FloatSpace />
        </>
      )}
    </Screen>
  )
}

/** Nothing to answer. With a filter on, other kinds may still be waiting. */
function Empty({ filtered }: { filtered: boolean }) {
  if (filtered) return <Note title={t('activity.emptyFilter')} />
  return <Note title={t('activity.empty')}>{t('activity.emptyHelp')}</Note>
}

/** One activity (DESIGN.md activity-row). Says what happened and where first, then takes the answer in place. */
function Item({
  icon,
  kind,
  where,
  when,
  name,
  face,
  onPress,
  children,
}: {
  icon: IconName
  kind: string
  where: string
  when: string
  name: string
  face: ReactNode
  /** Pressing the name opens the conversation. */
  onPress(): void
  children: ReactNode
}) {
  const colors = useColors()
  const large = useLargeText()
  return (
    <View
      style={{
        marginHorizontal: -EDGE,
        paddingHorizontal: EDGE,
        paddingTop: SIZES['space.3'],
        paddingBottom: EDGE,
        borderBottomWidth: 1,
        borderBottomColor: colors.lineSubtle,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[kind, name, where, when].filter(Boolean).join(', ')}
        onPress={onPress}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: SIZES['space.2'] }}>
          <Icon name={icon} size={16} color={colors.muted} />
          <Text kind="meta" color="muted" numberOfLines={large ? 3 : 1} style={{ flex: 1 }}>
            <Text kind="badge" color="strong">
              {kind}
            </Text>
            {where && ` · ${where}`}
          </Text>
          <Text kind="meta" color="muted">
            {when}
          </Text>
          <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colors.badgeFill }} />
        </View>
        <View style={{ flexDirection: 'row', gap: SIZES['space.3'] }}>
          {face}
          <Text kind="name" color="strong" numberOfLines={1} style={{ flex: 1 }}>
            {name}
          </Text>
        </View>
      </Pressable>
      {/* Sits under the name so it reads like a message. Uses the full width with large text. */}
      <View style={{ marginLeft: large ? 0 : 38 + SIZES['space.3'], marginTop: large ? SIZES['space.2'] : -14 }}>
        {children}
      </View>
    </View>
  )
}

/** Answers in place. A question that does not fit is answered in the sheet. */
function InlineAsk({ ask }: { ask: PendingAsk }) {
  if (answersInline(ask.item)) return <AskCard inline session={ask} item={ask.item} />
  return (
    <View style={{ gap: SIZES['space.3'] }}>
      <Text color="strong" numberOfLines={4}>
        {askTitle(ask.item)}
      </Text>
      <Button
        label={t('ask.open')}
        onPress={() => gate.tap() && router.push({ pathname: '/answer', params: { first: askKey(ask) } })}
      />
    </View>
  )
}
