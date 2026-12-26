import type { ChannelMessage, Room } from '@pitter/protocol'
import { useRef, useState, type ComponentRef } from 'react'
import { ActivityIndicator, Pressable, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection, useRooms } from '../connection/provider'
import { josa, t } from '../i18n'
import { useDraft } from '../state/device-drafts'
import { gate } from '../state/press'
import { newId, originalRecipient, roomTargets } from '../state/rooms'
import { useDmPlace } from './dm'
import { Icon, type IconName } from './icons'
import { EDGE } from './parts'
import { PlacePicker } from './place-picker'
import { why } from './room'
import { useSuggest } from './suggest'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

/** Who receives the draft. Empty when someone is called by name, because they receive it. */
function useReceiver(room: Room | undefined, root: ChannelMessage | undefined, text: string): string | undefined {
  const { teams = [], members = [] } = useConnection().lists.teams ?? {}
  if (!room || text.includes('@all') || [...teams, ...members].some((x) => text.includes(`@${x.name}`)))
    return undefined
  const takes = (name: string) => ({ name, s: josa(name, '이', '가') })
  const answerer = originalRecipient(room, root, members)
  if (answerer) return t('room.takes', takes(answerer))
  const lead = members.find((m) => m.id === room.leadId)?.name
  return lead && t('room.takesLead', takes(lead))
}

/** Composer for a channel or DM (DESIGN.md composer). Drafts are kept per channel and thread. */
export function RoomComposer({
  roomId,
  name,
  thread,
  dm,
}: {
  roomId: string
  name: string
  thread: string | undefined
  /** Bot id for a DM. The place to work is picked here. */
  dm?: string | undefined
}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { rooms, lists, phase } = useConnection()
  const { data } = useRooms()
  const { at, all, place, pick } = useDmPlace(dm, thread)
  const room = data.rooms.find((r) => r.id === roomId)
  const root = thread ? data.messages.find((m) => m.roomId === roomId && m.id === thread) : undefined
  const [text, setText] = useDraft(`room/${roomId}/${thread ?? ''}`)
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string>()
  // One id per draft, so the server accepts a resent message only once.
  const [id, setId] = useState(newId)
  // Keeps the latest text to detect typing during a send.
  const latest = useRef(text)
  const ready = phase.kind === 'connected'
  const write = (next: string) => {
    // An edited draft is a new message.
    if (problem) setId(newId())
    setProblem(undefined)
    latest.current = next
    setText(next)
  }
  const { teams = [], members = [] } = lists.teams ?? {}
  const receiver = useReceiver(room, root, text)
  const [tall, setTall] = useState(false)
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const suggest = useSuggest({
    text,
    onText: write,
    people: dm
      ? []
      : [
          ...(room ? roomTargets(room, teams, members) : []),
          { kind: 'team', id: 'all', name: t('suggest.everyone'), detail: t('suggest.everyoneHelp') },
        ],
    disabled: !ready,
    load: { from: 'channel', read: () => rooms.skills() },
  })
  const hint = thread ? t('room.reply') : t(dm ? 'dm.placeholder' : 'room.placeholder', { name })
  const send = () => {
    const said = text.trim()
    if (!said || !ready || sending || !gate.tap()) return
    setSending(true)
    setProblem(undefined)
    rooms
      .act({
        kind: 'post',
        id,
        roomId,
        text: said,
        ...(thread ? { threadId: thread } : {}),
        ...(at ? { dmRef: { hostId: at.hostId, worktreeId: at.worktreeId } } : {}),
      })
      .then(
        () => {
          // Keep what was typed during the send.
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
        borderWidth: 1,
        borderBottomWidth: 0,
        marginHorizontal: -1,
        borderColor: colors.lineSubtle,
        borderTopLeftRadius: SIZES['radius.panel'],
        borderTopRightRadius: SIZES['radius.panel'],
        backgroundColor: colors.raised,
        paddingBottom: Math.max(insets.bottom, SIZES['space.2']),
        paddingLeft: EDGE + insets.left,
        paddingRight: EDGE + insets.right,
      }}
    >
      <View style={{ width: '100%', maxWidth: 760, alignSelf: 'center', gap: SIZES['space.1'] }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t(tall ? 'room.shrink' : 'room.grow')}
          accessibilityState={{ expanded: tall }}
          onPress={() => setTall(!tall)}
          hitSlop={{ top: 14, bottom: 6 }}
          style={{ height: 28, alignSelf: 'center', width: 96, alignItems: 'center', paddingTop: SIZES['space.2'] }}
        >
          <View style={{ width: 44, height: 4, borderRadius: 2, backgroundColor: colors.lineControl }} />
        </Pressable>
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
        {suggest.list}
        {dm && !thread && (
          <PlacePicker
            label={t('room.where')}
            all={all}
            place={place}
            none={t('dm.noPlace')}
            disabled={sending}
            onPick={(ref) => {
              // A new place makes a new message. Keeps it apart from an earlier request that may have arrived.
              if (problem) setId(newId())
              pick(ref)
            }}
          />
        )}
        <TextInput
          ref={input}
          accessibilityLabel={hint}
          placeholder={hint}
          placeholderTextColor={colors.muted}
          multiline
          value={text}
          // Do not lock the field while sending. Locking drops the keyboard and interrupts typing.
          onChangeText={write}
          {...suggest.input}
          style={{
            minHeight: tall ? 180 : SIZES['size.touch'],
            maxHeight: tall ? 320 : 160,
            textAlignVertical: 'top',
            paddingHorizontal: SIZES['space.1'],
            paddingVertical: SIZES['space.2'],
            color: colors.strong,
            fontSize: 16,
          }}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.2'] }}>
          {!dm && (
            <Tool
              icon="at"
              label={t('room.call')}
              disabled={!ready}
              onPress={() => {
                suggest.insert('@')
                input.current?.focus()
              }}
            />
          )}
          <Tool
            icon="slash"
            label={t('room.skill')}
            disabled={!ready}
            onPress={() => {
              suggest.insert('/')
              input.current?.focus()
            }}
          />
          <Text kind="meta" color="muted" numberOfLines={2} style={{ flex: 1 }}>
            {receiver}
          </Text>
          <Tool
            icon="send"
            label={t('talk.send')}
            disabled={!ready || !text.trim() || sending}
            busy={sending}
            fill
            onPress={send}
          />
        </View>
      </View>
    </View>
  )
}

/** Round button under the field. `fill` uses the accent color while it can be pressed. */
function Tool({
  icon,
  label,
  disabled,
  busy = false,
  fill = false,
  onPress,
}: {
  icon: IconName
  label: string
  disabled: boolean
  busy?: boolean
  fill?: boolean
  onPress(): void
}) {
  const colors = useColors()
  const lit = fill && (!disabled || busy)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: SIZES['size.touch'],
        height: SIZES['size.touch'],
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: lit ? colors.accentFill : colors.control,
        }}
      >
        {busy ? (
          <ActivityIndicator size="small" color={colors.accentOn} />
        ) : (
          <Icon name={icon} size={21} color={lit ? colors.accentOn : disabled ? colors.muted : colors.body} />
        )}
      </View>
    </Pressable>
  )
}
