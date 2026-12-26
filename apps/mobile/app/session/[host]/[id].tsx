import { isPendingAsk } from '@pitter/protocol'
import { useLocalSearchParams } from 'expo-router'
import { useLayoutEffect } from 'react'
import { View } from 'react-native'
import { useConnection, useTalk } from '../../../src/connection/provider'
import { t } from '../../../src/i18n'
import { gate } from '../../../src/state/press'
import { spacesOf } from '../../../src/state/spaces'
import { findSession, sessionStatus, whoIs, type SessionRef } from '../../../src/state/views'
import { assistantName } from '../../../src/ui/names'
import { Composer } from '../../../src/ui/composer'
import { Button, IconButton, Note, openOptions, openTerminal, Screen, StatusLabel } from '../../../src/ui/parts'
import { SpaceStrip } from '../../../src/ui/space'
import { TalkList } from '../../../src/ui/talk'
import { Text } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'

export default function Session() {
  const { host, id } = useLocalSearchParams<{ host: string; id: string }>()
  const { lists } = useConnection()
  const session = { hostId: host, sessionId: id }
  const s = findSession(lists, session)
  const who = whoIs(lists, session)
  const head = {
    back: true,
    linked: true,
    title: who.assistant ? assistantName(lists) : who.name,
    subtitle: [who.host, who.branch, s?.model ?? s?.agent].filter(Boolean).join(' · '),
    ...(s
      ? {
          action: (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.1'] }}>
              <StatusLabel status={sessionStatus(lists, s)} />
              {s.terminalId === undefined && (
                <IconButton name="settings" label={t('options.open')} onPress={() => openOptions(session)} />
              )}
            </View>
          ),
        }
      : {}),
  }
  const terminalId = s?.terminalId
  if (s && terminalId !== undefined)
    return (
      <Screen {...head}>
        {s.lastMessage && <Text selectable>{s.lastMessage}</Text>}
        <Note action={<Button kind="primary" label={t('term.show')} onPress={() => openTerminal(host, terminalId)} />}>
          {t('talk.terminal')}
        </Note>
      </Screen>
    )
  return <Chat key={`${host}/${id}`} session={session} head={head} />
}

/** Also subscribes to a new chat that is not in the list yet. The computer tells us whether the chat is closed. */
function Chat({ session, head }: { session: SessionRef; head: Omit<Parameters<typeof Screen>[0], 'children'> }) {
  const talk = useTalk(session)
  const spaces = spacesOf(useConnection().lists, session)
  const asks = talk.items
    .filter(isPendingAsk)
    .map((i) => `${i.id}/${i.revision}`)
    .join(' ')
  // Ignore presses right after the next question arrives in the same place.
  useLayoutEffect(() => gate.changed(), [asks])
  return (
    <Screen
      {...head}
      fill
      footer={
        <>
          {spaces.length > 0 && <SpaceStrip spaces={spaces} />}
          <Composer session={session} talk={talk} />
        </>
      }
    >
      <TalkList session={session} talk={talk} />
    </Screen>
  )
}
