import { isPendingAsk } from '@pitter/protocol'
import { useLocalSearchParams } from 'expo-router'
import { useLayoutEffect } from 'react'
import { useConnection, useTalk } from '../../../src/connection/provider'
import { t } from '../../../src/i18n'
import { gate } from '../../../src/state/press'
import { findSession, sessionStatus, whoIs, type SessionRef } from '../../../src/state/views'
import { Composer } from '../../../src/ui/composer'
import { Button, Note, openTerminal, Screen, StatusLabel } from '../../../src/ui/parts'
import { TalkList } from '../../../src/ui/talk'
import { Text } from '../../../src/ui/theme'

export default function Session() {
  const { host, id } = useLocalSearchParams<{ host: string; id: string }>()
  const { lists } = useConnection()
  const session = { hostId: host, sessionId: id }
  const s = findSession(lists, session)
  const who = whoIs(lists, session)
  const head = {
    back: true,
    linked: true,
    title: who.assistant ? t('bots.assistant') : who.name,
    subtitle: [who.host, who.branch, s?.model ?? s?.agent].filter(Boolean).join(' · '),
    ...(s ? { action: <StatusLabel status={sessionStatus(lists, s)} /> } : {}),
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

/** 목록에 아직 없는 새 대화도 구독한다. 닫힌 대화인지는 컴퓨터가 알려 준다. */
function Chat({ session, head }: { session: SessionRef; head: Omit<Parameters<typeof Screen>[0], 'children'> }) {
  const talk = useTalk(session)
  const asks = talk.items
    .filter(isPendingAsk)
    .map((i) => `${i.id}/${i.revision}`)
    .join(' ')
  // 다음 질문이 같은 자리에 온 직후의 누름은 받지 않는다.
  useLayoutEffect(() => gate.changed(), [asks])
  return (
    <Screen {...head} fill footer={<Composer session={session} talk={talk} />}>
      <TalkList session={session} talk={talk} />
    </Screen>
  )
}
