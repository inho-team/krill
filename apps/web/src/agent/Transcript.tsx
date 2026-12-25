import { chatFontOf } from '../settings/appearance.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import './channel-mode.css'
import type { AgentItem } from '@pitter/protocol'
import { MessageRail } from './MessageRail.js'
import { TranscriptContext, type Navigation } from './VirtualRows.js'
import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { Stick } from './use-stick.js'
import { useI18n } from '../i18n/index.js'

type Props = {
  reply?: (item: AgentItem) => void
  navigationRef?: RefObject<Navigation | null>
  scroller: RefObject<HTMLDivElement | null>
  log: RefObject<HTMLDivElement | null>
  items: AgentItem[]
  stick: Stick
  mobile: boolean
  children: ReactNode
}

export function Transcript({ scroller, log, items, stick, mobile, children, reply, navigationRef }: Props) {
  const { settings } = usePitterSettings()
  const { t } = useI18n()
  const local = useRef<Navigation | null>(null)
  const navigation = navigationRef ?? local
  // 가상 목록에서 코드가 화면 밖으로 나가도 줄바꿈 선택을 유지한다.
  const [wrappedCode] = useState(() => new Set<string>())
  const viewport = useMemo(
    () => ({ scroller, navigation, reply, settle: stick.settle, wrappedCode }),
    [scroller, navigation, reply, stick.settle, wrappedCode],
  )
  return (
    <div
      className="transcript-viewport"
      style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
    >
      <div
        ref={scroller}
        onScroll={stick.onScroll}
        style={{
          flex: 1,
          minHeight: 0,
          position: 'relative',
          overflowY: 'auto',
          overflowAnchor: 'none',
          transform: 'translateZ(0)',
        }}
      >
        <div
          ref={log}
          role="log"
          style={{
            maxWidth: { comfortable: 768, wide: 1024, full: 'none' }[settings.nativeChatWidth],
            lineHeight: settings.nativeChatLineHeight,
            ...chatFontOf(settings, mobile),

            margin: '0 auto',
            padding: mobile ? 16 : '40px 21px 32px',
            boxSizing: 'border-box',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          <TranscriptContext.Provider value={viewport}>{children}</TranscriptContext.Provider>
        </div>
      </div>
      <MessageRail navigation={navigation} items={items} log={log} scroller={scroller} />
      <button
        type="button"
        className="chat-jump"
        aria-label={t('agent.jumpLatest')}
        title={t('agent.jumpLatest')}
        inert={!stick.showJump}
        aria-hidden={!stick.showJump}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          stick.follow()
          stick.settle()
        }}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 5v14m-7-7 7 7 7-7" />
        </svg>
      </button>
    </div>
  )
}
