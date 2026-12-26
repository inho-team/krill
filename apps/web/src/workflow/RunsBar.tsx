import { branchLabel, triggerLabel } from './labels.js'
import type { WorkflowRun, WorkflowNode } from '@pitter/protocol'
import type { MessageKey } from '../i18n/en.js'
import { useI18n, type Translate, reviewReply, serverText } from '../i18n/index.js'
import { useNow } from '../settings/useNow.js'
import { BadgePill, RUN_BADGE } from './kinds.js'

type Props = {
  nodes: WorkflowNode[]
  runs: WorkflowRun[]
  selected?: string
  onSelect(id: string): void
  onDecide(runId: string, option: string): void
  onCancel(runId: string): void
}

function age(t: Translate, ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 60) return t('wf.age.min', { n: m })
  const h = Math.round(m / 60)
  return h < 24 ? t('wf.age.hour', { n: h }) : t('wf.age.day', { n: Math.round(h / 24) })
}

/** 바닥 실행 기록 줄(시안 4.11절). 고른 실행의 사람 결정 버튼과 취소. */
export function RunsBar({ nodes, runs, selected, onSelect, onDecide, onCancel }: Props) {
  const { t } = useI18n()
  const now = useNow(30_000)
  const list = [...runs].sort((a, b) => b.number - a.number).slice(0, 6)
  const cur = runs.find((r) => r.id === selected)
  const live = cur && (cur.status === 'running' || cur.status === 'waiting')
  return (
    <section
      aria-label={t('wf.recentRuns')}
      style={{
        minHeight: 40,
        padding: '6px 16px',
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 16,
        borderTop: '1px solid var(--line)',
        background: 'var(--panel)',
        fontSize: 12,
        color: 'var(--muted)',
      }}
    >
      <span style={{ fontWeight: 600, color: 'var(--text3)' }}>{t('wf.recentRuns')}</span>
      {list.length === 0 && <span>{t('wf.noRuns')}</span>}
      {list.map((r) => (
        <button
          key={r.id}
          aria-pressed={r.id === selected}
          onClick={() => onSelect(r.id)}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            height: 26,
            padding: '0 8px',
            borderRadius: 7,
            background: r.id === selected ? 'var(--active)' : 'transparent',
            color: 'var(--muted)',
            fontSize: 12,
          }}
        >
          <span style={{ fontFamily: 'var(--mono, monospace)', color: 'var(--text3)' }}>#{r.number}</span>
          <BadgePill badge={RUN_BADGE[r.status]} label={t(RUN_BADGE[r.status].key as MessageKey)} />
          <span>
            {t('wf.runMeta', { trigger: triggerLabel(t, r.trigger), age: age(t, (r.endedAt ?? now) - r.startedAt) })}
          </span>
        </button>
      ))}
      {cur?.need && (
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
          <span style={{ color: 'var(--redtext)' }}>{cur.need.prompt}</span>
          {cur.need.options.map((o) => (
            <button
              key={o}
              onClick={() => onDecide(cur.id, o)}
              style={{
                height: 26,
                padding: '0 10px',
                borderRadius: 7,
                fontSize: 12,
                border: '1px solid var(--line2)',
                color: /^reject/i.test(o) ? 'var(--redtext)' : 'var(--text)',
              }}
            >
              {branchLabel(
                t,
                nodes.find((n) => n.id === cur.need?.nodeId),
                o,
              )}
            </button>
          ))}
        </span>
      )}
      {cur?.followUp && (
        <b role="status" style={{ color: 'var(--purple)' }}>
          {t('wf.follow')} {cur.followUp.number} · {cur.followUp.from} → {cur.followUp.to}
        </b>
      )}
      {cur?.followUpStop && <span>{t(`wf.stop.${cur.followUpStop}`)}</span>}
      {!!cur?.replies?.length && (
        <details style={{ maxHeight: '32vh', overflow: 'auto', maxWidth: '100%' }}>
          <summary style={{ cursor: 'pointer' }}>
            {t('wf.results')} · {cur.replies.length}
          </summary>
          {cur.replies.map((r, i) => (
            <div
              key={i}
              style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', padding: 10, color: 'var(--text)' }}
            >
              {r.requestedBy ? (
                <>
                  <strong style={{ color: 'var(--purple)' }}>
                    {t('wf.follow')} · {r.requestedBy} → {r.name}
                  </strong>
                  <div style={{ color: 'var(--muted)', marginBlock: 5 }}>{r.question}</div>
                </>
              ) : (
                <strong>{r.name}</strong>
              )}
              <div>{reviewReply(r.text)}</div>
            </div>
          ))}
        </details>
      )}
      {cur?.error && (
        <span style={{ color: 'var(--redtext)', marginLeft: cur.need ? 0 : 'auto' }}>{serverText(cur.error)}</span>
      )}
      {live && (
        <button
          onClick={() => onCancel(cur.id)}
          style={{ height: 26, padding: '0 10px', borderRadius: 7, fontSize: 12, border: '1px solid var(--line2)' }}
        >
          {t('wf.cancelRun')}
        </button>
      )}
    </section>
  )
}
