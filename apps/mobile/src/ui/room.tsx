import { isPending, type ChannelRun } from '@pitter/protocol'
import { router } from 'expo-router'
import { memo, useState } from 'react'
import { FlatList, Pressable, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RequestFailed } from '../connection/api'
import { useConnection } from '../connection/provider'
import { reviewReply, serverText, t } from '../i18n'
import { places } from '../state/delegate'
import { gate } from '../state/press'
import { splitCalls, type RoomLine, type RunLine } from '../state/rooms'
import { dayIn } from '../state/schedule'
import { findSession, sessionStatus, type SpaceRef } from '../state/views'
import { Icon, type IconName } from './icons'
import { Markdown } from './markdown'
import { PlacePicker } from './place-picker'
import { clock, Face, Note, openSession, StatusLabel } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'
import { useNow } from './use-now'
import { Visual } from './visual'
import { dayLabel } from './when'
import { runHref } from './workflow'

const EDGE = SIZES['space.4']

/** 컴퓨터가 거절한 까닭을 적는다. 닿았는지 모르면 다시 보낼지는 사람이 정한다. */
export const why = (e: unknown): string =>
  e instanceof RequestFailed && e.reason === 'refused'
    ? t('room.sendFailed', { detail: e.detail ?? '' }).trim()
    : t('room.sendUnknown')

/** 채널의 말. 마지막 말이 아래에 붙는다(DESIGN.md message-row). */
export function RoomList({
  roomId,
  thread,
  lines,
  empty,
}: {
  roomId: string
  thread: string | undefined
  lines: RoomLine[]
  empty: string
}) {
  const insets = useSafeAreaInsets()
  const now = useNow()
  if (!lines.length)
    return (
      <View style={{ paddingHorizontal: EDGE }}>
        <Note>{thread ? t('room.threadEmpty') : empty}</Note>
      </View>
    )
  // When one session speaks several times in a row, only the last message links to the conversation.
  const last = new Map(lines.map((l) => [l.session?.sessionId, l.message.id]))
  const rows = lines.map((line, i) => {
    const day = dayIn(line.message.at)
    const before = lines[i - 1]
    return {
      line,
      door: !!line.session && last.get(line.session.sessionId) === line.message.id,
      mark: thread
        ? i === 1
          ? t('room.replies', { n: lines.length - 1 })
          : undefined
        : !before || dayIn(before.message.at) !== day
          ? dayLabel(day, now)
          : undefined,
    }
  })
  return (
    <FlatList
      inverted
      data={rows.reverse()}
      keyExtractor={(l) => l.line.message.id}
      renderItem={({ item }) => (
        <View style={{ gap: EDGE }}>
          {item.mark && <Split day={!thread}>{item.mark}</Split>}
          <Line line={item.line} roomId={roomId} door={item.door} />
        </View>
      )}
      maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 80 }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentContainerStyle={{
        gap: EDGE,
        // The list is inverted, so its end is at the top. A thread reads from its first message down.
        ...(thread ? { flexGrow: 1, justifyContent: 'flex-end' as const } : {}),
        paddingVertical: EDGE,
        paddingLeft: EDGE + insets.left,
        paddingRight: EDGE + insets.right,
        width: '100%',
        maxWidth: 760,
        alignSelf: 'center',
      }}
    />
  )
}

/** Line that splits the conversation by date or reply count. */
function Split({ day, children }: { day: boolean; children: string }) {
  const colors = useColors()
  const rule = <View style={{ flex: 1, height: 1, backgroundColor: colors.lineSubtle }} />
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: day ? 0 : SIZES['space.3'] }}>
      {day && rule}
      <View
        style={
          day && {
            paddingHorizontal: SIZES['space.3'],
            paddingVertical: SIZES['space.1'],
            borderRadius: 999,
            borderWidth: 1,
            borderColor: colors.lineSubtle,
          }
        }
      >
        <Text kind="caption" color="muted" accessibilityRole="header">
          {children}
        </Text>
      </View>
      {rule}
    </View>
  )
}

const Line = memo(function Line({ line, roomId, door }: { line: RoomLine; roomId: string; door: boolean }) {
  const { lists } = useConnection()
  const { teams = [], members = [] } = lists.teams ?? {}
  const { message, author } = line
  const name = line.mine ? t('room.me') : (author?.name ?? message.name)
  const lost = (message.unassigned ?? [])
    .map((id) => members.find((m) => m.id === id)?.name)
    .filter(Boolean)
    .join(', ')
  return (
    <View style={{ flexDirection: 'row', gap: SIZES['space.3'] }}>
      <Face iconId={author?.iconId} name={name} color={line.mine ? '#475569' : author?.color} size={38} />
      <View style={{ flex: 1, gap: SIZES['space.1'] }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: SIZES['space.2'] }}>
          <Text kind="name" color="strong" numberOfLines={1} style={{ flexShrink: 1 }}>
            {name}
          </Text>
          <Text kind="meta" color="muted">
            {clock(message.at)}
          </Text>
        </View>
        {line.mine ? (
          <Said text={message.text} names={['all', ...teams.map((x) => x.name), ...members.map((x) => x.name)]} />
        ) : (
          (message.parts ?? [{ kind: 'text' as const, text: message.text }]).map((p, i) =>
            p.kind === 'text' ? (
              <Markdown key={i} text={i ? p.text : reviewReply(p.text)} />
            ) : line.session ? (
              <Visual key={`${i}/${p.file}`} session={line.session} file={p.file} title={p.title} over={p.over} />
            ) : (
              <Text key={i} color="muted">
                {p.title ?? p.file}
              </Text>
            ),
          )
        )}
        {lost !== '' && (
          <Text kind="support" color="muted">
            {t('room.recorded', { names: lost })}
          </Text>
        )}
        {line.runs.map((r) => (
          <Run key={r.run.id} line={r} />
        ))}
        {door && <Door session={line.session!} />}
        {line.replies !== undefined && (
          <Replies
            line={line}
            onPress={() => router.push({ pathname: '/room/[id]', params: { id: roomId, thread: message.threadId } })}
          />
        )}
      </View>
    </View>
  )
})

/** My message. Highlights the names it calls. */
function Said({ text, names }: { text: string; names: string[] }) {
  const colors = useColors()
  return (
    <Text selectable color="body">
      {splitCalls(text, names).map((p, i) =>
        p.call ? (
          <Text key={i} color="accentText" style={{ fontWeight: '600', backgroundColor: colors.needSoft }}>
            {p.text}
          </Text>
        ) : (
          p.text
        ),
      )}
    </Text>
  )
}

/** Link to the thread. With replies, shows who replied and the last time. */
function Replies({ line, onPress }: { line: RoomLine; onPress(): void }) {
  const members = useConnection().lists.teams?.members ?? []
  const n = line.replies ?? 0
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={n ? t('room.replies', { n }) : t('room.replyAdd')}
      onPress={onPress}
      // Looks shorter but keeps a 48 touch target.
      hitSlop={{ top: 8, bottom: 8 }}
      style={({ pressed }) => ({
        minHeight: 32,
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: SIZES['space.1'],
        opacity: pressed ? 0.6 : 1,
      })}
    >
      {n > 0 &&
        line.repliers?.slice(0, 3).map((id) => {
          const m = members.find((x) => x.id === id)
          return (
            <Face
              key={id ?? 'me'}
              iconId={m?.iconId}
              name={id === null ? t('room.me') : (m?.name ?? '')}
              color={id === null ? '#475569' : m?.color}
              size={24}
            />
          )
        })}
      <Text kind="section" color={n ? 'accentText' : 'muted'} style={{ marginLeft: n ? SIZES['space.1'] : 0 }}>
        {n ? t('room.replies', { n }) : t('room.replyAdd')}
      </Text>
      {line.repliedAt !== undefined && (
        <Text kind="meta" color="muted" style={{ marginLeft: SIZES['space.1'] }}>
          {clock(line.repliedAt)}
        </Text>
      )}
    </Pressable>
  )
}

/** Link to the conversation this message came from, with its title and status. */
function Door({ session }: { session: NonNullable<RoomLine['session']> }) {
  const colors = useColors()
  const { lists } = useConnection()
  const found = findSession(lists, session)
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => openSession(session)}
      style={({ pressed }) => ({
        minHeight: SIZES['size.touch'],
        marginTop: SIZES['space.1'],
        padding: SIZES['space.2'],
        paddingRight: SIZES['space.3'],
        borderRadius: SIZES['radius.card'],
        borderWidth: 1,
        borderColor: colors.lineSubtle,
        backgroundColor: pressed ? colors.control : colors.card,
        flexDirection: 'row',
        alignItems: 'center',
        gap: SIZES['space.3'],
      })}
    >
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: 9,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.badgeDone,
        }}
      >
        <Icon name="dm" size={20} color={colors.badgeOn} />
      </View>
      <View style={{ flex: 1 }}>
        <Text kind="section" color="strong" numberOfLines={1}>
          {found?.title || t('room.session')}
        </Text>
        {found && <StatusLabel status={sessionStatus(lists, found)} />}
      </View>
      {!!found?.title && (
        <Text kind="section" color="accentText">
          {t('room.session')}
        </Text>
      )}
    </Pressable>
  )
}

/** 글자로 된 단추. 누르는 자리는 48을 지킨다. */
function Link({ label, onPress }: { label: string; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: SIZES['size.touch'],
        justifyContent: 'center',
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Text kind="section" color="accentText">
        {label}
      </Text>
    </Pressable>
  )
}

const stateOf = (r: ChannelRun) =>
  r.phase && isPending(r)
    ? t(r.state === 'waiting' ? 'room.workerAsks' : `room.phase.${r.phase}`)
    : t(`room.${r.state}`)

/** 말 하나로 시작된 일의 지금 상태. 업무 절차를 골라야 하면 여기서 고른다. */
function Run({ line }: { line: RunLine }) {
  const { run } = line
  const text = run.flow
    ? `${run.flow.name} #${run.flow.number} · ${stateOf(run)} ${serverText(run.flow.step)}`.trim()
    : run.routing
      ? t('room.routing')
      : [line.who, stateOf(run)].filter(Boolean).join(' · ')
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      {!run.choices && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SIZES['space.3'] }}>
          <StatusLabel status={line.status} text={text} />
          {line.session && <Link label={t('room.session')} onPress={() => openSession(line.session!)} />}
          {run.flow && run.state === 'waiting' && (
            <Link label={t('room.decide')} onPress={() => router.push(runHref(run.flow!.runId))} />
          )}
        </View>
      )}
      {!!run.reason && (
        <Text kind="support" color="muted" selectable>
          {serverText(run.reason)}
        </Text>
      )}
      {run.choices && <Choices run={run} />}
    </View>
  )
}

function Choices({ run }: { run: ChannelRun }) {
  const colors = useColors()
  const { lists, rooms } = useConnection()
  const [where, setWhere] = useState<SpaceRef>()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  const all = places(lists)
  const place = all.find((p) => p.hostId === where?.hostId && p.worktreeId === where.worktreeId)
  const needsPlace = !run.recheck && (run.choices ?? []).some((c) => c.work)
  const choose = (workflowId: string | null, work: boolean) => {
    if (busy || !gate.tap()) return
    setBusy(true)
    setProblem(undefined)
    rooms
      .act({
        kind: 'choose',
        runId: run.id,
        workflowId,
        ...(work && place ? { workspace: { hostId: place.hostId, worktreeId: place.worktreeId } } : {}),
      })
      .catch((e: unknown) => setProblem(why(e)))
      .finally(() => setBusy(false))
  }
  const row = (key: string, icon: IconName, name: string, note: string, off: boolean, onPress: () => void) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      accessibilityLabel={[name, note].filter(Boolean).join(', ')}
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: SIZES['size.touch'],
        paddingHorizontal: SIZES['space.3'],
        paddingVertical: SIZES['space.2'],
        borderTopWidth: 1,
        borderTopColor: colors.lineSubtle,
        flexDirection: 'row',
        alignItems: 'center',
        gap: SIZES['space.3'],
        backgroundColor: pressed ? colors.control : undefined,
        opacity: off ? 0.45 : 1,
      })}
    >
      <Icon name={icon} size={20} color={colors.muted} />
      <Text kind="preview" color="strong" style={{ flex: 1 }}>
        {name}
      </Text>
      {note !== '' && (
        <Text kind="meta" color="muted">
          {note}
        </Text>
      )}
      <Icon name="next" size={16} color={colors.muted} />
    </Pressable>
  )
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      {needsPlace && <PlacePicker label={t('room.where')} all={all} place={place} onPick={setWhere} />}
      {needsPlace && !place && (
        <Text kind="support" color="muted">
          {t('room.needWhere')}
        </Text>
      )}
      <View
        style={{
          borderWidth: 1,
          borderColor: colors.lineSubtle,
          borderRadius: SIZES['radius.card'],
          backgroundColor: colors.card,
          overflow: 'hidden',
        }}
      >
        <Text kind="section" color="strong" style={{ padding: SIZES['space.3'] }}>
          {t('room.pickFlow')}
        </Text>
        {(run.choices ?? []).map((c) =>
          row(
            c.id,
            c.approval ? 'shield' : 'flow',
            serverText(c.name),
            c.approval ? t('room.approval') : '',
            busy || (!!c.work && !run.recheck && !place),
            () => choose(c.id, !!c.work),
          ),
        )}
        {row('direct', 'send', t(run.recheck ? 'room.cancel' : 'room.direct'), '', busy, () => choose(null, false))}
      </View>
      {problem && (
        <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
          {problem}
        </Text>
      )}
    </View>
  )
}
