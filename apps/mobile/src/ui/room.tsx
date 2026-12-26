import type { ChannelRun } from '@pitter/protocol'
import { router } from 'expo-router'
import { memo, useRef, useState } from 'react'
import { FlatList, Pressable, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RequestFailed } from '../connection/api'
import { useConnection, useRooms } from '../connection/provider'
import { t } from '../i18n'
import { places } from '../state/delegate'
import { useDraft } from '../state/device-drafts'
import { gate } from '../state/press'
import { newId, originalRecipient, roomTargets, type RoomLine, type RunLine } from '../state/rooms'
import type { SpaceRef } from '../state/views'
import { Mark } from './field'
import { Markdown } from './markdown'
import { Button, clock, Face, Note, openSession, StatusLabel } from './parts'
import { useSuggest } from './suggest'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'
import { runHref } from './workflow'

const EDGE = SIZES['space.4']

/** 컴퓨터가 거절한 까닭을 적는다. 닿았는지 모르면 다시 보낼지는 사람이 정한다. */
const why = (e: unknown): string =>
  e instanceof RequestFailed && e.reason === 'refused'
    ? t('room.sendFailed', { detail: e.detail ?? '' }).trim()
    : t('room.sendUnknown')

/** 채널의 말. 마지막 말이 아래에 붙는다(DESIGN.md message-row). */
export function RoomList({ roomId, thread, lines }: { roomId: string; thread: string | undefined; lines: RoomLine[] }) {
  const insets = useSafeAreaInsets()
  if (!lines.length)
    return (
      <View style={{ paddingHorizontal: EDGE }}>
        <Note>{t(thread ? 'room.threadEmpty' : 'room.empty')}</Note>
      </View>
    )
  return (
    <FlatList
      inverted
      data={[...lines].reverse()}
      keyExtractor={(l) => l.message.id}
      renderItem={({ item }) => <Line line={item} roomId={roomId} inThread={!!thread} />}
      maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 80 }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentContainerStyle={{
        gap: EDGE,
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

const Line = memo(function Line({ line, roomId, inThread }: { line: RoomLine; roomId: string; inThread: boolean }) {
  const { lists } = useConnection()
  const { message, author } = line
  const name = line.mine ? t('room.me') : (author?.name ?? message.name)
  const lost = (message.unassigned ?? [])
    .map((id) => lists.teams?.members.find((m) => m.id === id)?.name)
    .filter(Boolean)
    .join(', ')
  return (
    <View style={{ flexDirection: 'row', gap: SIZES['space.3'] }}>
      <Face name={name} color={author?.color} size={36} />
      <View style={{ flex: 1, gap: SIZES['space.1'] }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: SIZES['space.2'] }}>
          <Text kind="row-title" color="strong" numberOfLines={1} style={{ flexShrink: 1 }}>
            {name}
          </Text>
          <Text kind="caption" color="muted">
            {clock(message.at)}
          </Text>
        </View>
        {line.mine ? (
          <Text selectable color="strong">
            {message.text}
          </Text>
        ) : (
          <Markdown text={message.text} />
        )}
        {lost !== '' && (
          <Text kind="support" color="muted">
            {t('room.recorded', { names: lost })}
          </Text>
        )}
        {line.runs.map((r) => (
          <Run key={r.run.id} line={r} />
        ))}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.4'] }}>
          {!inThread && (
            <Link
              label={line.replies > 0 ? t('room.replies', { n: line.replies }) : t('room.reply')}
              onPress={() => router.push({ pathname: '/room/[id]', params: { id: roomId, thread: message.id } })}
            />
          )}
          {line.session && <Link label={t('room.session')} onPress={() => openSession(line.session!)} />}
        </View>
      </View>
    </View>
  )
})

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

const stateOf = (r: ChannelRun) => t(`room.${r.state}`)

/** 말 하나로 시작된 일의 지금 상태. 업무 절차를 골라야 하면 여기서 고른다. */
function Run({ line }: { line: RunLine }) {
  const { run } = line
  const text = run.flow
    ? `${run.flow.name} #${run.flow.number} · ${stateOf(run)} ${run.flow.step}`.trim()
    : run.routing
      ? t('room.routing')
      : run.choices
        ? t('room.pickFlow')
        : [line.who, stateOf(run)].filter(Boolean).join(' · ')
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SIZES['space.3'] }}>
        <StatusLabel status={line.status} text={text} />
        {line.session && !run.choices && <Link label={t('room.session')} onPress={() => openSession(line.session!)} />}
        {run.flow && run.state === 'waiting' && (
          <Link label={t('room.decide')} onPress={() => router.push(runHref(run.flow!.runId))} />
        )}
      </View>
      {!!run.reason && (
        <Text kind="support" color="muted" selectable>
          {run.reason}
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
  const [picking, setPicking] = useState(false)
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
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      {needsPlace && (
        <View
          style={{
            borderWidth: 1,
            borderColor: colors.lineSubtle,
            borderRadius: SIZES['radius.card'],
            overflow: 'hidden',
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: picking }}
            accessibilityLabel={`${t('room.where')}, ${place?.name ?? t('room.pickWhere')}`}
            onPress={() => setPicking(!picking)}
            style={({ pressed }) => ({
              minHeight: SIZES['size.touch'],
              flexDirection: 'row',
              alignItems: 'center',
              gap: SIZES['space.3'],
              paddingHorizontal: SIZES['space.3'],
              backgroundColor: pressed ? colors.control : colors.card,
            })}
          >
            <Text color={place ? 'strong' : 'muted'} style={{ flex: 1 }} numberOfLines={1}>
              {place ? [place.name, place.repo, place.host].join(' · ') : t('room.pickWhere')}
            </Text>
            <Text color="muted" allowFontScaling={false}>
              {picking ? '▴' : '▾'}
            </Text>
          </Pressable>
          {picking &&
            (all.length ? (
              all.map((p) => (
                <Pressable
                  key={`${p.hostId}/${p.worktreeId}`}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: p === place }}
                  onPress={() => {
                    setWhere({ hostId: p.hostId, worktreeId: p.worktreeId })
                    setPicking(false)
                  }}
                  style={({ pressed }) => ({
                    minHeight: SIZES['size.touch'],
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: SIZES['space.3'],
                    paddingHorizontal: SIZES['space.3'],
                    paddingVertical: SIZES['space.2'],
                    borderTopWidth: 1,
                    borderTopColor: colors.lineSubtle,
                    backgroundColor: pressed ? colors.control : undefined,
                  })}
                >
                  <Mark on={p === place} />
                  <View style={{ flex: 1 }}>
                    <Text color="strong">{p.name}</Text>
                    <Text kind="support" color="muted">{`${p.repo} · ${p.host}`}</Text>
                  </View>
                </Pressable>
              ))
            ) : (
              <Text color="muted" style={{ padding: SIZES['space.3'] }}>
                {t('new.noPlace')}
              </Text>
            ))}
        </View>
      )}
      {(run.choices ?? []).map((c) => (
        <Button
          key={c.id}
          label={c.approval ? `${c.name} · ${t('room.approval')}` : c.name}
          disabled={busy || (!!c.work && !run.recheck && !place)}
          onPress={() => choose(c.id, !!c.work)}
        />
      ))}
      {needsPlace && !place && (
        <Text kind="support" color="muted">
          {t('room.needWhere')}
        </Text>
      )}
      <Button
        label={t(run.recheck ? 'room.cancel' : 'room.direct')}
        disabled={busy}
        onPress={() => choose(null, false)}
      />
      {problem && (
        <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
          {problem}
        </Text>
      )}
    </View>
  )
}

/** 채널에 올릴 말을 쓰는 칸(DESIGN.md composer). 쓰던 글은 채널과 스레드마다 남는다. */
export function RoomComposer({ roomId, name, thread }: { roomId: string; name: string; thread: string | undefined }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { rooms, lists, phase } = useConnection()
  const { data } = useRooms()
  const room = data.rooms.find((r) => r.id === roomId)
  const root = thread ? data.messages.find((m) => m.roomId === roomId && m.id === thread) : undefined
  const [text, setText] = useDraft(`room/${roomId}/${thread ?? ''}`)
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string>()
  // 같은 글을 다시 보내도 서버가 한 번만 받게 글마다 id를 하나 쓴다.
  const [id, setId] = useState(newId)
  // 보내는 사이에 더 쓴 글을 알기 위해 마지막으로 쓴 글을 따로 둔다.
  const latest = useRef(text)
  const ready = phase.kind === 'connected'
  const write = (next: string) => {
    // 글을 고치면 다른 말이다.
    if (problem) setId(newId())
    setProblem(undefined)
    latest.current = next
    setText(next)
  }
  const { teams = [], members = [] } = lists.teams ?? {}
  const receiver = room && originalRecipient(room, root, members)
  const suggest = useSuggest({
    text,
    onText: write,
    people: [
      ...(room ? roomTargets(room, teams, members) : []),
      { kind: 'team', id: 'all', name: t('suggest.everyone'), detail: t('suggest.everyoneHelp') },
    ],
    disabled: !ready,
    load: { from: 'channel', read: () => rooms.skills() },
  })
  const hint = thread ? t('room.reply') : t('room.placeholder', { name })
  const send = () => {
    const said = text.trim()
    if (!said || !ready || sending || !gate.tap()) return
    setSending(true)
    setProblem(undefined)
    rooms
      .act({ kind: 'post', id, roomId, text: said, ...(thread ? { threadId: thread } : {}) })
      .then(
        () => {
          // 보내는 사이에 더 쓴 글은 남긴다.
          const rest = latest.current.trim() === said ? '' : latest.current.replace(said, '').trimStart()
          latest.current = rest
          setText(rest)
          setId(newId())
        },
        (e: unknown) => setProblem(why(e)),
      )
      .finally(() => setSending(false))
  }
  return (
    <View
      style={{
        borderTopWidth: 1,
        borderTopColor: colors.lineSubtle,
        backgroundColor: colors.raised,
        paddingTop: SIZES['space.2'],
        paddingBottom: Math.max(insets.bottom, SIZES['space.2']),
        paddingLeft: EDGE + insets.left,
        paddingRight: EDGE + insets.right,
      }}
    >
      <View style={{ width: '100%', maxWidth: 760, alignSelf: 'center', gap: SIZES['space.2'] }}>
        {problem && (
          <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
            {problem}
          </Text>
        )}
        {!ready && (
          <Text kind="support" color="muted">
            {t('room.offline')}
          </Text>
        )}
        {ready && !text && (
          <Text kind="caption" color="muted">
            {receiver ? t('room.replyOriginal', { name: receiver }) : t(thread ? 'room.replyLead' : 'room.routingHelp')}
          </Text>
        )}
        {suggest.list}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: SIZES['space.2'] }}>
          <TextInput
            accessibilityLabel={hint}
            placeholder={hint}
            placeholderTextColor={colors.muted}
            multiline
            value={text}
            // 보내는 동안에도 칸을 잠그지 않는다. 잠그면 자판이 내려가 이어서 쓰기 어렵다.
            onChangeText={write}
            {...suggest.input}
            style={{
              flex: 1,
              minHeight: SIZES['size.touch'],
              maxHeight: 160,
              paddingHorizontal: SIZES['space.3'],
              paddingTop: SIZES['space.3'],
              paddingBottom: SIZES['space.3'],
              borderWidth: 1,
              borderColor: colors.lineControl,
              borderRadius: SIZES['radius.control'],
              backgroundColor: colors.card,
              color: colors.strong,
              fontSize: 16,
            }}
          />
          <Button
            kind="primary"
            label={t('talk.send')}
            busy={sending}
            disabled={!ready || !text.trim()}
            onPress={send}
          />
        </View>
      </View>
    </View>
  )
}
