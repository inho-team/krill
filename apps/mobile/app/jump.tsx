import { router, type Href } from 'expo-router'
import { useMemo, useState } from 'react'
import { TextInput, View } from 'react-native'
import { useConnection, useRooms } from '../src/connection/provider'
import { t } from '../src/i18n'
import { findJumps, jumpItems, roomJumps, type JumpItem, type JumpTo } from '../src/state/jump'
import { connectionJumps } from '../src/state/connections'
import { openServer } from '../src/ui/connection-parts'
import { useDmHref } from '../src/ui/dm'
import { assistantName } from '../src/ui/names'
import { Card, Note, openSession, openTerminal, openTicket, Row, Screen, SectionTitle } from '../src/ui/parts'
import { Text, useColors } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { useConnections } from '../src/ui/use-connections'

const ACTIONS = ['new', 'ticket', 'bots', 'settings', 'admin'] as const
type Action = (typeof ACTIONS)[number]

/** 고른 곳을 연다. 이 화면은 닫고 그 자리에 연다. */
function open(to: JumpTo, dm: (memberId: string) => Href | undefined) {
  router.back()
  if (to.kind === 'room') return router.push({ pathname: '/room/[id]', params: { id: to.id } })
  if (to.kind === 'session') return openSession(to)
  if (to.kind === 'bot') return router.push(dm(to.memberId) ?? { pathname: '/new', params: { member: to.memberId } })
  if (to.kind === 'worktree')
    return router.push({ pathname: '/worktree/[host]/[id]', params: { host: to.hostId, id: to.worktreeId } })
  if (to.kind === 'terminal') return openTerminal(to.hostId, to.terminalId)
  if (to.kind === 'server') return openServer(to.id)
  if (to.kind === 'ticket') return openTicket(to.id)
  const action = to.id as Action
  if (action === 'ticket') return openTicket('new')
  router.push(`/${action}`)
}

/** 빠른 이동. 앱이 이미 받아 둔 대화·Bot·워크트리·터미널·티켓·동작과 저장한 서버에서 찾는다. */
export default function Jump() {
  const colors = useColors()
  const { lists } = useConnection()
  const dm = useDmHref()
  const rooms = useRooms()
  const dms = rooms.phase === 'ready'
  const servers = useConnections().data?.connections
  const [query, setQuery] = useState('')
  const items = useMemo<JumpItem[]>(
    () => [
      ...roomJumps(rooms.data.rooms),
      ...jumpItems(lists, assistantName(lists), dms),
      ...connectionJumps(servers ?? []),
      ...ACTIONS.map((id) => ({
        id: `action/${id}`,
        group: 'actions' as const,
        title: t(`jump.action.${id}`),
        detail: '',
        to: { kind: 'action' as const, id },
      })),
    ],
    [lists, servers, dms, rooms.data.rooms],
  )
  const found = findJumps(items, query)
  const searching = query.trim() !== ''
  // 묻지 않았으면 종류마다 묶고, 찾았으면 맞는 순서대로 한 묶음에 보인다.
  const groups = searching
    ? [found]
    : found.reduce<JumpItem[][]>((all, x) => {
        const last = all[all.length - 1]
        if (last?.[0]?.group === x.group) last.push(x)
        else all.push([x])
        return all
      }, [])
  return (
    <Screen sheet title={t('jump.title')}>
      <TextInput
        autoFocus
        accessibilityLabel={t('jump.title')}
        placeholder={t('jump.placeholder')}
        placeholderTextColor={colors.muted}
        value={query}
        maxLength={200}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        clearButtonMode="while-editing"
        onChangeText={setQuery}
        onSubmitEditing={() => found[0] && open(found[0].to, dm)}
        style={{
          minHeight: SIZES['size.touch'],
          paddingHorizontal: SIZES['space.3'],
          paddingVertical: SIZES['space.3'],
          borderWidth: 1,
          borderColor: colors.lineControl,
          borderRadius: SIZES['radius.control'],
          backgroundColor: colors.card,
          color: colors.strong,
          fontSize: 16,
        }}
      />
      {found.length === 0 && <Note>{t('jump.none')}</Note>}
      {groups.map((rows) => (
        <View key={searching ? 'found' : rows[0]!.group}>
          {searching ? (
            <View style={{ height: SIZES['space.4'] }} />
          ) : (
            <SectionTitle>{t(`jump.${rows[0]!.group}`)}</SectionTitle>
          )}
          <Card>
            {rows.map((x, i) => (
              <Row
                key={x.id}
                first={i === 0}
                label={[x.title, x.detail, searching ? t(`jump.${x.group}`) : ''].filter(Boolean).join(', ')}
                onPress={() => open(x.to, dm)}
              >
                <View style={{ flex: 1 }}>
                  <Text color="strong" numberOfLines={1}>
                    {x.title}
                  </Text>
                  {(x.detail || searching) && (
                    <Text kind="support" color="muted" numberOfLines={1}>
                      {[searching ? t(`jump.${x.group}`) : '', x.detail].filter(Boolean).join(' · ')}
                    </Text>
                  )}
                </View>
              </Row>
            ))}
          </Card>
        </View>
      ))}
    </Screen>
  )
}
