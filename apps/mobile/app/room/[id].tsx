import type { Member } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useConnection, useRooms } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { dmRoom, isDm, threadPlace } from '../../src/state/dms'
import { findWorktree } from '../../src/state/views'
import { roomLines } from '../../src/state/rooms'
import { BesideDm } from '../../src/ui/dm'
import { JumpButton, Note, Screen } from '../../src/ui/parts'
import { RoomList } from '../../src/ui/room'
import { RoomComposer } from '../../src/ui/room-composer'

/** 채널이나 Bot과의 DM(dm:<Bot id>) 하나의 대화. thread가 있으면 그 스레드만 보인다. */
export default function Room() {
  const { id, thread } = useLocalSearchParams<{ id: string; thread?: string }>()
  const { lists } = useConnection()
  const rooms = useRooms()
  const members = lists.teams?.members ?? []
  const room = rooms.data.rooms.find((r) => r.id === id)
  const bot = isDm(id) ? members.find((m) => dmRoom(m.id) === id) : undefined
  if (bot && rooms.phase === 'ready') return <Dm bot={bot} thread={thread} />
  if (!room)
    return (
      <Screen back linked title="">
        <Note>
          {t(rooms.phase === 'loading' || !lists.teams ? 'common.loading' : isDm(id) ? 'bot.gone' : 'room.gone')}
        </Note>
      </Screen>
    )
  const lead = members.find((m) => m.id === room.leadId)
  const lines = roomLines(rooms.data, id, thread, members)
  return (
    <Screen
      back
      linked
      fill
      chat
      title={thread ? t('room.thread') : `#${room.name}`}
      {...(thread ? {} : { onTitle: () => router.push({ pathname: '/room-info/[id]', params: { id } }) })}
      action={<JumpButton />}
      subtitle={
        thread
          ? `#${room.name}`
          : [lead && t('room.lead', { name: lead.name }), t('room.members', { n: room.participants.length })]
              .filter(Boolean)
              .join(' · ')
      }
      footer={<RoomComposer key={`${id}/${thread ?? ''}`} roomId={id} name={room.name} thread={thread} />}
    >
      <RoomList roomId={id} thread={thread} lines={lines} empty={t('room.empty')} />
    </Screen>
  )
}

/** Bot과의 DM. 새 말마다 스레드가 생기고, 첫 말에 바로 온 답은 이어서 보인다. */
function Dm({ bot, thread }: { bot: Member; thread: string | undefined }) {
  const { lists } = useConnection()
  const { data } = useRooms()
  const id = dmRoom(bot.id)
  const at = thread ? threadPlace(data, thread) : undefined
  const where = at && (findWorktree(lists, at.hostId, at.worktreeId)?.worktree.displayName || at.worktreeId)
  return (
    <Screen
      back
      linked
      fill
      chat
      title={thread ? t('room.thread') : bot.name}
      subtitle={thread ? [bot.name, where ?? t('dm.noPlace')].join(' · ') : bot.role || t('bot.edit')}
      {...(thread ? {} : { onTitle: () => router.push({ pathname: '/bot/[id]', params: { id: bot.id } }) })}
      action={<JumpButton />}
      footer={<RoomComposer key={`${id}/${thread ?? ''}`} roomId={id} name={bot.name} thread={thread} dm={bot.id} />}
    >
      {!thread && <BesideDm member={bot} />}
      <RoomList
        roomId={id}
        thread={thread}
        lines={roomLines(data, id, thread, lists.teams?.members ?? [], true)}
        empty={t('dm.empty', { name: bot.name })}
      />
    </Screen>
  )
}
