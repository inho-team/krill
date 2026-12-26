import {
  NODE_KINDS,
  newNode,
  orderSteps,
  type Member,
  type NodeKind,
  type Team,
  type Workflow,
  type WorkflowInput,
  type WorkflowRun,
  type WorkflowScope,
} from '@pitter/protocol'
import { useState } from 'react'
import type { MessageKey } from '../i18n/en.js'
import { displayWorkflow, originalLabels } from '../workflow/template-labels.js'
import { branchLabel } from '../workflow/labels.js'
import { useI18n } from '../i18n/index.js'
import { BackIcon } from '../theme/icons.js'
import { BadgePill, NodeIcon, STEP_BADGE, isBackLabel } from '../workflow/kinds.js'
import { Sheet } from './NewTabSheet.js'

type Props = {
  workflow: Workflow
  runs: WorkflowRun[]
  teams: Team[]
  members: Member[]
  onSave(input: WorkflowInput): Promise<void>
  onOn(on: boolean): Promise<void>
  onTest(): Promise<void>
  onDecide(runId: string, option: string): Promise<void>
  onOwner(scope: WorkflowScope, ownerId: string): void
  onClose(): void
}

/** 모바일 워크플로우(시안 5.15·5.16절): 노드 그래프 대신 세로 단계 목록. 자유 편집은 데스크톱. */
export function WorkflowScreen(p: Props) {
  const { t, lang } = useI18n()
  const wf = displayWorkflow(lang, p.workflow, p.members)
  const [adding, setAdding] = useState(false)
  const steps = orderSteps(wf)
  const mine = p.runs.filter((r) => r.workflowId === wf.id)
  const run = mine.find((r) => r.need) ?? [...mine].sort((a, b) => b.number - a.number)[0]
  const team = wf.scope === 'team' ? p.teams.find((x) => x.id === wf.ownerId) : undefined
  const owner = team?.name ?? p.members.find((m) => m.id === wf.ownerId)?.name ?? ''
  const title = (id: string) => wf.nodes.find((n) => n.id === id)?.title ?? id

  const toScope = (scope: WorkflowScope) => {
    if (scope === wf.scope) return
    if (scope === 'member') {
      const id = team?.leadId ?? team?.memberIds[0] ?? p.members[0]?.id
      if (id) p.onOwner('member', id)
    } else {
      const id = p.teams.find((x) => x.memberIds.includes(wf.ownerId))?.id ?? p.teams[0]?.id
      if (id) p.onOwner('team', id)
    }
  }
  const addStep = (kind: NodeKind) => {
    setAdding(false)
    const last = steps.at(-1)
    const n = newNode(
      kind,
      t(`wf.kind.${kind}` as MessageKey),
      wf.nodes,
      last ? { x: last.x, y: last.y + 150 } : undefined,
    )
    if (kind === 'human.check') n.config = { ...n.config, prompt: t('wf.checkPrompt') }
    let i = wf.edges.length + 1
    while (wf.edges.some((e) => e.id === `e${i}`)) i++
    void p
      .onSave({
        ...originalLabels(p.workflow, wf, { name: wf.name, nodes: [...wf.nodes, n] }),
        edges: last ? [...wf.edges, { id: `e${i}`, from: last.id, to: n.id }] : wf.edges,
      })
      .catch(() => {})
  }
  const seg = (on: boolean) =>
    ({
      height: 34,
      padding: '0 16px',
      borderRadius: 8,
      fontSize: 13,
      background: on ? 'var(--active)' : 'transparent',
      color: on ? 'var(--text)' : 'var(--text4)',
    }) as const

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={wf.name}
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 38,
        background: 'var(--bg)',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '12px 8px 4px' }}>
        <button
          aria-label={t('wf.back')}
          onClick={p.onClose}
          style={{ width: 44, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          <BackIcon size={20} />
        </button>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <span
            style={{
              fontSize: 17,
              fontWeight: 600,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {wf.name}
          </span>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>
            {t('wf.subtitle', { owner, state: wf.on ? t('wf.onState') : t('wf.off') })}
          </span>
        </div>
        <button
          onClick={() => void p.onTest().catch(() => {})}
          style={{ height: 36, padding: '0 12px', borderRadius: 10, border: '1px solid var(--line2)', fontSize: 13 }}
        >
          {t('wf.test')}
        </button>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '6px 16px 10px' }}>
        <div
          style={{
            display: 'flex',
            padding: 3,
            borderRadius: 10,
            background: 'var(--panel)',
            border: '1px solid var(--line2)',
          }}
        >
          <button aria-pressed={wf.scope === 'team'} onClick={() => toScope('team')} style={seg(wf.scope === 'team')}>
            {t('wf.teams')}
          </button>
          <button
            aria-pressed={wf.scope === 'member'}
            onClick={() => toScope('member')}
            style={seg(wf.scope === 'member')}
          >
            {t('wf.agent')}
          </button>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, marginLeft: 'auto' }}>
          <input
            type="checkbox"
            aria-label={t('wf.on')}
            checked={wf.on}
            onChange={(e) => void p.onOn(e.target.checked).catch(() => {})}
          />
          {t('wf.on')}
        </label>
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '4px 16px 24px' }}>
        {run?.need && (
          <div
            style={{
              margin: '0 0 14px',
              padding: 12,
              borderRadius: 12,
              background: 'var(--redbg)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <span style={{ fontSize: 13.5, color: 'var(--redtext)' }}>
              #{run.number} · {run.need.prompt}
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              {run.need.options.map((o) => (
                <button
                  key={o}
                  onClick={() => void p.onDecide(run.id, o).catch(() => {})}
                  style={{
                    flex: 1,
                    height: 40,
                    borderRadius: 10,
                    border: '1px solid var(--line2)',
                    background: 'var(--bg)',
                    fontSize: 14,
                    color: /^reject/i.test(o) ? 'var(--redtext)' : 'var(--text)',
                  }}
                >
                  {branchLabel(
                    t,
                    wf.nodes.find((n) => n.id === run.need?.nodeId),
                    o,
                  )}
                </button>
              ))}
            </div>
          </div>
        )}
        <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {steps.map((n, i) => {
            const step = run?.steps[n.id]
            const back = wf.edges.filter((e) => e.from === n.id && isBackLabel(e.label))
            return (
              <li key={n.id} style={{ display: 'flex', gap: 12 }}>
                <div style={{ width: 36, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <NodeIcon node={n} members={p.members} size={36} />
                  {i < steps.length - 1 && (
                    <span style={{ width: 2, flex: 1, minHeight: 14, background: 'var(--line2)' }} />
                  )}
                </div>
                <div
                  style={{
                    flex: 1,
                    minWidth: 0,
                    padding: '2px 0 14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 3,
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span data-title style={{ fontSize: 14.5, fontWeight: 600 }}>
                      {n.title}
                    </span>
                    {step && <BadgePill badge={STEP_BADGE[step]} label={t(STEP_BADGE[step].key as MessageKey)} />}
                  </span>
                  {n.sub && <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{n.sub}</span>}
                  {back.map((e) => (
                    <span
                      key={e.id}
                      style={{
                        alignSelf: 'flex-start',
                        marginTop: 4,
                        padding: '2px 8px',
                        borderRadius: 999,
                        fontSize: 11.5,
                        border: '1px solid var(--line2)',
                        color: 'var(--redtext)',
                      }}
                    >
                      {`${branchLabel(t, n, e.label ?? '')} → ${title(e.to)}`}
                    </span>
                  ))}
                </div>
              </li>
            )
          })}
        </ol>
        <button
          onClick={() => setAdding(true)}
          style={{
            width: '100%',
            height: 46,
            borderRadius: 12,
            border: '1.5px dashed var(--line2)',
            color: 'var(--text4)',
            fontSize: 14,
          }}
        >
          {t('wf.addStep')}
        </button>
        <p style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--muted)', textAlign: 'center' }}>
          {t('wf.mobileHint')}
        </p>
      </div>
      {adding && (
        <Sheet title={t('wf.pickKind')} onClose={() => setAdding(false)} zIndex={40}>
          <div style={{ display: 'flex', flexDirection: 'column', padding: '0 8px 16px' }}>
            {NODE_KINDS.filter((k) => k.runnable && k.group !== 'trigger').map((k) => (
              <button
                key={k.kind}
                onClick={() => addStep(k.kind)}
                style={{ height: 46, textAlign: 'left', padding: '0 12px', fontSize: 14, borderRadius: 10 }}
              >
                {t(`wf.kind.${k.kind}` as MessageKey)}
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </div>
  )
}
