import type { Member } from '@pitter/protocol'
import { router, type Href } from 'expo-router'
import { useMemo, useState } from 'react'
import { Pressable, View } from 'react-native'
import { useConnection, useRooms } from '../connection/provider'
import { t } from '../i18n'
import { places } from '../state/delegate'
import { besideDm, dmPlace, dmRoom, threadPlace } from '../state/dms'
import { isOpen } from '../state/layout'
import type { BotRow, SpaceRef } from '../state/views'
import { useGo, useOpened } from './columns'
import { openSession, sessionHref, StatusLabel, useSessionOpen } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

/** Bot의 DM을 여는 주소. 컴퓨터의 pitter가 채널을 모르면 없다. */
export function useDmHref(): (memberId: string | undefined) => Href | undefined {
  const known = useRooms().phase !== 'unsupported'
  return useMemo(
    () => (memberId) => (known && memberId ? { pathname: '/room/[id]', params: { id: dmRoom(memberId) } } : undefined),
    [known],
  )
}

/** 목록 칸에서 이 Bot의 DM이 옆에 열려 있는가. */
export function useDmOpen(memberId: string | undefined): boolean {
  const opened = useOpened()
  return !!memberId && isOpen(opened, 'room/[id]', { id: dmRoom(memberId) })
}

/** What pressing a Bot row does. Opens the DM; without DMs (the assistant, older computers) opens the live conversation, or else the new task screen. */
export function useBotDoor(row: BotRow): { open: (() => void) | undefined; on: boolean } {
  const go = useGo()
  const dm = useDmHref()(row.memberId)
  const dmOn = useDmOpen(row.memberId)
  const sessionOn = useSessionOpen(row.session)
  const href = dm ?? (row.session && sessionHref(row.session))
  const { memberId } = row
  const open = href
    ? () => go(href)
    : memberId
      ? () => router.push({ pathname: '/new', params: { member: memberId } })
      : undefined
  return { open, on: dm ? dmOn : sessionOn }
}

/** DM에 쓰는 말이 일할 곳. 스레드는 처음 정한 곳에서 하고, 새 말은 고를 수 있다. */
export function useDmPlace(dm: string | undefined, thread: string | undefined) {
  const { lists } = useConnection()
  const { data } = useRooms()
  // 고르지 않았으면 undefined, 워크트리 없이 하기로 골랐으면 null이다.
  const [picked, setPicked] = useState<SpaceRef | null>()
  const pick = (ref: SpaceRef | undefined) => setPicked(ref ?? null)
  if (!dm) return { at: undefined, all: [], place: undefined, pick }
  const all = places(lists)
  if (thread) return { at: threadPlace(data, thread), all, place: undefined, pick }
  const ref = picked === undefined ? dmPlace(lists, data, dm) : picked
  const place = ref ? all.find((p) => p.hostId === ref.hostId && p.worktreeId === ref.worktreeId) : undefined
  return { at: place, all, place, pick }
}

/** DM 위의 한 줄. DM과 따로 이어 가는 메인 대화나 답을 기다리는 대화로 간다. */
export function BesideDm({ member }: { member: Member }) {
  const colors = useColors()
  const { lists } = useConnection()
  const beside = besideDm(lists, member)
  if (!beside) return null
  const { session, kind } = beside
  const label = t(`dm.${kind}`)
  const status = kind === 'need' ? 'need' : session.status === 'working' ? 'work' : 'idle'
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[label, session.title, t(`status.${status}`)].filter(Boolean).join(', ')}
      onPress={() => openSession(session)}
      style={({ pressed }) => ({
        minHeight: SIZES['size.touch'],
        flexDirection: 'row',
        alignItems: 'center',
        gap: SIZES['space.3'],
        paddingHorizontal: SIZES['space.4'],
        paddingVertical: SIZES['space.2'],
        borderBottomWidth: 1,
        borderBottomColor: colors.lineSubtle,
        backgroundColor: pressed ? colors.control : kind === 'need' ? colors.needBg : colors.raised,
      })}
    >
      <View style={{ flex: 1 }}>
        <Text kind="section" color="strong">
          {label}
        </Text>
        {!!session.title && (
          <Text kind="support" color="muted" numberOfLines={1}>
            {session.title}
          </Text>
        )}
      </View>
      <StatusLabel status={status} />
    </Pressable>
  )
}
