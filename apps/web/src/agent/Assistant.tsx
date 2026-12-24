import type { CSSProperties } from 'react'
import { usePitter, worktreeOptions, type PitterStore, type WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { Avatar } from '../chrome/AgentsPanel.js'

export type Target = WorktreeRef & { sessionId?: string }
// 저장된 옛 대화도 읽도록 이름을 바꾸기 전 문장과 표지를 함께 받는다.
const INTROS = ['당신은 Pitter의 개인 비서입니다.', '당신은 Krill의 개인 비서입니다.']
const request = '\n[Pitter 사용자 요청]\n'
const scope = '[Pitter 작업 대상 JSON]\n'
const renamed = (text: string) =>
  text.replace('[Krill 작업 대상 JSON]\n', scope).replace('\n[Krill 사용자 요청]\n', request)
export function assistantMessage(text: string, target?: Target) {
  if (!target) return text
  return (
    scope +
    JSON.stringify({ hostId: target.hostId, worktreeId: target.worktreeId, sessionId: target.sessionId }) +
    request +
    text
  )
}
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

// 정렬이 수시로 바뀌어도 같은 기기의 같은 대상을 선택한다.
const spaceKey = (w: WorktreeRef) => JSON.stringify([w.hostId, w.worktreeId])
const sessionKey = (s: Target) => JSON.stringify([s.hostId, s.worktreeId, s.sessionId])
const field: CSSProperties = {
  minWidth: 0,
  flex: '1 1 180px',
  height: 32,
  padding: '0 8px',
  border: '1px solid var(--line)',
  background: 'var(--surface)',
  color: 'var(--text)',
  fontSize: 12,
  borderRadius: 7,
}
export function AssistantScope({
  store,
  target,
  onChange,
}: {
  store: PitterStore
  target: Target | undefined
  onChange: (t?: Target) => void
}) {
  const { t } = useI18n()
  const hosts = usePitter(store, (s) => s.hosts)
  const trees = usePitter(store, (s) => s.trees)
  const agents = usePitter(store, (s) => s.agents)
  const main = usePitter(store, (s) => s.assistant)
  const spaces = worktreeOptions(hosts, trees).filter(
    (w) => w.host.state === 'connected' && !(main?.hostId === w.hostId && main.worktreeId === w.worktreeId),
  )
  const index = spaces.findIndex((w) => w.hostId === target?.hostId && w.worktreeId === target.worktreeId)
  const visible = new Set(spaces.map(spaceKey))
  const list = Object.values(agents)
    .flat()
    .filter((s) => !(s.hostId === main?.hostId && s.sessionId === main.sessionId))
  const sessions = target
    ? list.filter((s) => s.hostId === target.hostId && s.worktreeId === target.worktreeId)
    : list.filter((s) => visible.has(spaceKey(s)))
  const current = sessions.find((s) => s.sessionId === target?.sessionId)
  const unavailable = !!target && (index < 0 || (!!target.sessionId && !current))
  return (
    <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)', background: 'var(--panel)' }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <select
          aria-label={t('assistant.space')}
          style={field}
          value={!target ? '' : index < 0 ? 'lost' : spaceKey(target)}
          onChange={(e) => {
            const w = spaces.find((w) => spaceKey(w) === e.target.value)
            onChange(w ? { hostId: w.hostId, worktreeId: w.worktreeId } : undefined)
          }}
        >
          <option value="">{t('assistant.all')}</option>
          {target && index < 0 && (
            <option value="lost" disabled>
              {t('assistant.unavailable')}
            </option>
          )}
          {spaces.map((w) => (
            <option key={spaceKey(w)} value={spaceKey(w)}>
              {w.host.name} / {w.repo.name} / {w.w.displayName}
            </option>
          ))}
        </select>
        <select
          aria-label={t('assistant.session')}
          style={field}
          value={target?.sessionId && !current ? 'lost' : current ? sessionKey(current) : ''}
          onChange={(e) => {
            const s = sessions.find((s) => sessionKey(s) === e.target.value)
            onChange(
              s
                ? { hostId: s.hostId, worktreeId: s.worktreeId, sessionId: s.sessionId }
                : target
                  ? { hostId: target.hostId, worktreeId: target.worktreeId }
                  : undefined,
            )
          }}
        >
          <option value="">
            {t('assistant.sessions')} ({sessions.length})
          </option>
          {target?.sessionId && !current && (
            <option value="lost" disabled>
              {t('assistant.unavailable')}
            </option>
          )}
          {sessions.map((s) => (
            <option key={sessionKey(s)} value={sessionKey(s)}>
              {!target ? hosts.find((h) => h.id === s.hostId)?.name + ' / ' : ''}
              {s.title || s.agent} · {t(`agent.status.${s.status}`)}
            </option>
          ))}
        </select>
        {current && (
          <button
            className="row"
            style={{ fontSize: 12, color: 'var(--accent)', padding: 6 }}
            onClick={() => store.attachAgent(current.hostId, current.sessionId)}
          >
            {t('assistant.open')}
          </button>
        )}
      </div>
      <div style={{ fontSize: 12, marginTop: 8, color: unavailable ? 'var(--redtext)' : 'var(--muted)' }}>
        {unavailable
          ? t('assistant.unavailable')
          : current
            ? t(`agent.status.${current.status}`)
            : t('assistant.counts', {
                working: sessions.filter((s) => s.status === 'working').length,
                attention: sessions.filter((s) => s.status === 'attention').length,
              })}
      </div>
    </div>
  )
}
