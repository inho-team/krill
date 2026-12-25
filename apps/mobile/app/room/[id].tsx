import { useLocalSearchParams } from 'expo-router'
import { useConnection, useRooms } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { roomLines } from '../../src/state/rooms'
import { Note, Screen } from '../../src/ui/parts'
import { RoomComposer, RoomList } from '../../src/ui/room'

/** 채널 하나의 대화. thread가 있으면 그 스레드만 보인다. */
export default function Room() {
  const { id, thread } = useLocalSearchParams<{ id: string; thread?: string }>()
  const { lists } = useConnection()
  const rooms = useRooms()
  const room = rooms.data.rooms.find((r) => r.id === id)
  if (!room)
    return (
      <Screen back linked title="">
        <Note>{t(rooms.phase === 'loading' ? 'common.loading' : 'room.gone')}</Note>
      </Screen>
    )
  const members = lists.teams?.members ?? []
  const lead = members.find((m) => m.id === room.leadId)
  const lines = roomLines(rooms.data, id, thread, members)
  return (
    <Screen
      back
      linked
      fill
      title={thread ? t('room.thread') : `# ${room.name}`}
      subtitle={
        thread
          ? `# ${room.name}`
          : [lead && t('room.lead', { name: lead.name }), t('room.members', { n: room.participants.length })]
              .filter(Boolean)
              .join(' · ')
      }
      footer={<RoomComposer key={`${id}/${thread ?? ''}`} roomId={id} name={room.name} thread={thread} />}
    >
      <RoomList roomId={id} thread={thread} lines={lines} />
    </Screen>
  )
}
