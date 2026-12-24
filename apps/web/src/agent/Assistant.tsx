import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { Avatar } from '../chrome/AgentsPanel.js'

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

export function AssistantButton({ store, onOpen }: { store: PitterStore; onOpen?: () => void }) {
  const { t } = useI18n()
  const main = usePitter(store, (s) => s.assistant)
  const selected = usePitter(store, (s) =>
    s.tabs.some((x) => x.id === s.activeTabId && x.kind === 'agent' && x.assistant),
  )
  const status = usePitter(store, (s) =>
    main ? s.agents[main.hostId]?.find((x) => x.sessionId === main.sessionId)?.status : undefined,
  )
  return (
    <button
      className="row"
      aria-label={t('assistant.name')}
      aria-pressed={selected}
      onClick={() => {
        if (!store.openAssistant()) return store.notify(new Error(t('assistant.noLocal')))
        onOpen?.()
      }}
      style={{
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        margin: '14px 14px 8px',
        padding: '12px 14px',
        borderRadius: 10,
        background: selected ? 'var(--active)' : 'var(--surface)',
        border: '1px solid var(--line)',
        textAlign: 'left',
        color: 'var(--text)',
      }}
    >
      <Avatar m={{ name: 'Pitter', color: '#3866bb' }} size={30} font={15} />
      <span style={{ flex: 1, minWidth: 0, display: 'grid', gap: 4 }}>
        <strong style={{ fontSize: 13 }}>{t('assistant.name')}</strong>
        <span style={{ fontSize: 11, color: 'var(--muted)' }}>{t('assistant.main')}</span>
      </span>
      {main && (
        <span
          style={{
            fontSize: 11,
            color: status === 'attention' ? 'var(--redtext)' : status === 'working' ? 'var(--accent)' : 'var(--muted)',
          }}
        >
          {t(`agent.status.${status ?? 'unknown'}`)}
        </span>
      )}
    </button>
  )
}
