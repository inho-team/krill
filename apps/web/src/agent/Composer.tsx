import { useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { ArrowUpIcon, ChevronDown, MicIcon, PlusIcon, ShieldIcon } from '../theme/icons.js'
import { EngineMark } from './EngineMark.js'

type Props = {
  agent: string
  /** 화면에 쓰는 엔진 이름(Claude Code 등). */
  agentName: string
  working: boolean
  /** 세션을 만드는 중이라 보낼 수 없다. */
  busy?: boolean
  contextPercent?: number
  fixedModel?: boolean
  modelLabel?: string
  effortLabel?: string
  /** 모델 버튼 위에 뜨는 메뉴(열려 있지 않으면 null). */
  modelMenu: ReactNode
  onModelClick(): void
  onSend(text: string): void | boolean
  onStop(): void
}

/** 컴포저(01-design-mockup 4.2절). Enter 보내기, ⇧Enter 줄바꿈, 한글 조합 중 Enter는 무시한다. */
export function Composer(p: Props) {
  const { t } = useI18n()
  const [text, setText] = useState('')
  const later = t('next.title')
  const send = () => {
    const body = text.trim()
    if (!body || p.busy) return
    if (p.onSend(body) === false) return
    setText('')
  }
  const iconBtn = {
    width: 36,
    height: 36,
    borderRadius: 10,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'var(--text4)',
  } as const
  return (
    <div style={{ padding: '12px 24px 20px', maxWidth: 760, width: '100%', margin: '0 auto', boxSizing: 'border-box' }}>
      <div
        data-composer
        style={{
          border: '1px solid var(--line2)',
          borderRadius: 18,
          padding: '12px 10px 10px 16px',
          background: 'var(--surface)',
          boxShadow: '0 1px 0 rgba(0,0,0,.08)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <textarea
          rows={2}
          value={text}
          placeholder={t('agent.placeholder', { agent: p.agentName })}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey) return
            // 한글 등 조합 중의 Enter는 글자 확정이다(keyCode 229는 Safari 조합 Enter).
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            e.preventDefault()
            send()
          }}
          style={{
            resize: 'none',
            display: 'block',
            padding: 0,
            margin: 0,
            border: 'none',
            outline: 'none',
            background: 'transparent',
            color: 'var(--text)',
            fontSize: 14,
            lineHeight: 1.5,
            fontFamily: 'inherit',
          }}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <button aria-label={t('agent.attachFiles')} title={later} disabled style={{ ...iconBtn, opacity: 0.6 }}>
            <PlusIcon size={18} />
          </button>
          <button aria-label={t('agent.permissions')} title={later} disabled style={{ ...iconBtn, opacity: 0.6 }}>
            <ShieldIcon size={17} />
          </button>
          <span style={{ flex: 1 }} />
          <div style={{ position: 'relative' }} onMouseDown={(e) => e.stopPropagation()}>
            <button
              disabled={p.fixedModel}
              aria-label={t('agent.model')}
              aria-expanded={p.modelMenu !== null}
              onClick={p.onModelClick}
              style={{
                height: 36,
                padding: '0 10px',
                borderRadius: 10,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 13,
                whiteSpace: 'nowrap',
                background: p.modelMenu ? 'var(--hover)' : 'transparent',
              }}
            >
              <EngineMark agent={p.agent} size={16} />
              <span style={{ fontWeight: 600, color: 'var(--text)' }}>{p.modelLabel ?? t('agent.modelDefault')}</span>
              {p.effortLabel && <span style={{ color: 'var(--muted)' }}>{p.effortLabel}</span>}
              {!p.fixedModel && <ChevronDown size={12} />}
            </button>
            {p.modelMenu}
          </div>
          <ContextRing percent={p.contextPercent} />
          <button
            aria-label={t('agent.voice')}
            title={later}
            disabled
            style={{ ...iconBtn, color: 'var(--muted)', opacity: 0.6 }}
          >
            <MicIcon size={17} />
          </button>
          {p.working ? (
            <button
              aria-label={t('agent.stop', { agent: p.agentName })}
              title={t('agent.stopTitle')}
              onClick={p.onStop}
              style={{
                width: 36,
                height: 36,
                marginLeft: 4,
                borderRadius: '50%',
                background: 'var(--hover)',
                border: '1px solid var(--line3)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <span style={{ width: 12, height: 12, borderRadius: 2, background: 'var(--text)' }} />
            </button>
          ) : (
            <button
              aria-label={t('agent.send')}
              title={t('agent.send')}
              onClick={send}
              disabled={!text.trim() || p.busy}
              style={{
                width: 36,
                height: 36,
                marginLeft: 4,
                borderRadius: '50%',
                background: text.trim() ? 'var(--accent)' : 'var(--hover)',
                color: text.trim() ? '#1b1c1f' : 'var(--muted)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <ArrowUpIcon size={16} stroke={2.4} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/** 컨텍스트 링: 36 칸 안 20px 링. 값이 없으면 빈 칸만 둔다. */
function ContextRing({ percent }: { percent?: number }) {
  const { t } = useI18n()
  const r = 8
  const c = 2 * Math.PI * r
  const p = percent === undefined ? undefined : Math.max(0, Math.min(100, percent))
  return (
    <span
      title={p === undefined ? undefined : t('agent.context', { percent: Math.round(p) })}
      style={{ width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
    >
      {p !== undefined && (
        <svg width={20} height={20} viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r={r} fill="none" stroke="var(--line3)" strokeWidth="2.5" />
          <circle
            cx="10"
            cy="10"
            r={r}
            fill="none"
            stroke={p >= 80 ? '#F2685E' : 'var(--accent)'}
            strokeWidth="2.5"
            strokeDasharray={`${(c * p) / 100} ${c}`}
            transform="rotate(-90 10 10)"
            strokeLinecap="round"
          />
        </svg>
      )}
    </span>
  )
}
