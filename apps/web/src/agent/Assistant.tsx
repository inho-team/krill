import { memberSession, memberStatus } from '@pitter/protocol'
import type { CSSProperties } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { Avatar, MEMBER_BADGE } from '../chrome/AgentsPanel.js'

// 저장된 옛 대화도 읽도록 이름을 바꾸기 전 문장과 표지를 함께 받는다.
const INTROS = ['당신은 Pitter의 개인 비서입니다.', '당신은 Krill의 개인 비서입니다.']
const request = '\n[Pitter 사용자 요청]\n'
const scope = '[Pitter 작업 대상 JSON]\n'
const renamed = (text: string) =>
  text.replace('[Krill 작업 대상 JSON]\n', scope).replace('\n[Krill 사용자 요청]\n', request)
/** 옛 대화의 메시지 앞에 붙은 안내와 작업 대상을 뺀다. */
export function visibleRequest(text: string) {
  const ours = INTROS.some((s) => text.startsWith(s))
  if (ours || text.startsWith('[Krill 작업 대상 JSON]\n')) text = renamed(text)
  if (ours && text.includes(request)) text = renamed(text.slice(text.indexOf(request) + request.length))
  if (text.startsWith(scope) && text.includes(request)) return text.slice(text.indexOf(request) + request.length)
  return text
}

/**
 * Bots 목록 맨 위의 기본 Bot. 늘 있는 비서 대화 하나를 연다.
 * 설정·워크플로우는 아직 지원하지 않아 단추를 두지 않는다.
 */
export function DefaultBotRow({ store, onOpen, large }: { store: PitterStore; onOpen?: () => void; large?: boolean }) {
  const { t } = useI18n()
  const main = usePitter(store, (s) => s.assistant)
  const agents = usePitter(store, (s) => s.agents)
  const selected = usePitter(store, (s) =>
    s.tabs.some((x) => x.id === s.activeTabId && x.kind === 'agent' && x.assistant),
  )
  const bound = main ? { session: main } : {}
  const status = memberStatus(bound, agents)
  const badge = MEMBER_BADGE[status]
  return (
    <button
      className="row"
      data-default-bot
      aria-pressed={selected}
      onClick={() => {
        if (!store.openAssistant()) return store.notify(new Error(t('assistant.noLocal')))
        onOpen?.()
      }}
      style={{
        width: '100%',
        display: 'flex',
        alignItems: large ? 'center' : 'flex-start',
        gap: large ? 12 : 10,
        padding: large ? '10px 8px' : '11px 8px',
        borderRadius: large ? 12 : 8,
        background: selected ? 'var(--active)' : undefined,
        textAlign: 'left',
        color: 'var(--text)',
      }}
    >
      <Avatar m={{ name: 'Pitter', color: '#3866bb' }} size={large ? 40 : 30} font={large ? 16 : 13} />
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: large ? 3 : 5 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <span style={{ ...ellipsis, fontSize: large ? 15 : 13, fontWeight: 600 }}>{t('assistant.name')}</span>
          <span style={{ ...tag(large), background: 'var(--taggray)', color: 'var(--text4)' }}>
            {t('assistant.default')}
          </span>
          <span style={{ ...tag(large), marginLeft: 'auto', background: badge.bg, color: badge.fg }}>
            {t(`team.status.${status}`)}
          </span>
        </span>
        <span
          style={{
            ...ellipsis,
            fontSize: large ? 13 : 12,
            color: status === 'need' ? 'var(--redtext)' : 'var(--text4)',
          }}
        >
          {memberSession(bound, agents)?.lastMessage ?? t('assistant.main')}
        </span>
      </span>
    </button>
  )
}

const ellipsis: CSSProperties = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
const tag = (large?: boolean): CSSProperties => ({
  flex: 'none',
  padding: large ? '1px 7px' : '1px 6px',
  borderRadius: 4,
  fontSize: large ? 11 : 10.5,
  fontWeight: 600,
  lineHeight: large ? '16px' : '15px',
})
