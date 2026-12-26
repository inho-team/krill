import type { AgentVisual, ChannelMessage, ChannelRef, ChannelSession } from '@pitter/protocol'
import { useMemo, type ReactNode, type RefObject } from 'react'
import { Markdown } from '../agent/Markdown.js'
import { Visual, type VisualSource } from '../agent/Visual.js'
import { reviewReply } from '../i18n/index.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'

/** 답을 쓴 세션에서 파일과 그림을 여는 방법. */
export type RoomReader = {
  files(at: ChannelRef, children: ReactNode): ReactNode
  visual(at: ChannelSession, file: string, lang: 'ko' | 'en', signal: AbortSignal): Promise<AgentVisual>
}

/** 채널의 글. 사람이 쓴 글은 그대로, 봇의 답은 채팅처럼 꾸미고 중간의 그림도 그 자리에 보인다. */
export function RoomText({
  message,
  session,
  place,
  reader,
  scroller,
}: {
  message: ChannelMessage
  session: ChannelSession | undefined
  /** The worktree that holds the files named in the text. */
  place: ChannelRef | undefined
  reader: RoomReader
  scroller: RefObject<HTMLElement | null>
}) {
  const { settings } = usePitterSettings()
  const { visual } = reader
  // 채널 상태를 새로 받아도 그림을 다시 읽지 않게 세션의 값으로만 바뀐다.
  const key = session && JSON.stringify(session)
  const source = useMemo<VisualSource>(() => {
    const at = key ? (JSON.parse(key) as ChannelSession) : undefined
    return { scroller, ...(at ? { read: (file, lang, signal) => visual(at, file, lang, signal) } : {}) }
  }, [key, visual, scroller])
  if (message.author === null) return <div className="room-text room-plain">{message.text}</div>
  const parts = message.parts ?? [{ kind: 'text' as const, text: message.text }]
  const body = parts.map((p, i) =>
    p.kind === 'text' ? (
      <Markdown key={i} source={JSON.stringify([message.id, i])} text={i ? p.text : reviewReply(p.text)} />
    ) : settings.nativeChatInlineVisuals ? (
      <Visual key={i} source={source} file={p.file} title={p.title} over={p.over} mobile={false} />
    ) : (
      <span key={i} className="mono">
        {p.title || p.file}
      </span>
    ),
  )
  return <div className="room-text">{place ? reader.files(place, body) : body}</div>
}
