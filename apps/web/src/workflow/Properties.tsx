import {
  REWORK_LIMIT,
  reviewSources,
  TICKET_STATUSES,
  nodeGroup,
  outcomes,
  type Member,
  type Team,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowScope,
} from '@pitter/protocol'
import { useState, type CSSProperties, type ReactNode } from 'react'
import type { MessageKey } from '../i18n/en.js'
import { branchLabel } from './labels.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'

import { Targets } from './ProcessDialog.js'
type Props = {
  spaces?: { hostId: string; worktreeId: string; label: string }[] | undefined
  teams?: Team[]
  node: WorkflowNode
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
  members: Member[]
  scope: WorkflowScope
  onPatch(p: Partial<WorkflowNode>): void
  onConfig(c: Record<string, unknown>): void
  onConnect(to: string): void
  onEdgeLabel(id: string, label: string): void
  onRemoveEdge(id: string): void
  onDelete(): void
}

const label: CSSProperties = { fontSize: 11.5, fontWeight: 600, color: 'var(--text4)' }
const box: CSSProperties = {
  height: 32,
  padding: '0 10px',
  borderRadius: 8,
  border: '1px solid var(--line2)',
  background: 'var(--bg)',
  color: 'var(--text)',
  fontSize: 12.5,
  width: '100%',
  boxSizing: 'border-box',
}
const area: CSSProperties = {
  ...box,
  height: 'auto',
  padding: '8px 10px',
  lineHeight: 1.55,
  resize: 'vertical',
  fontFamily: 'inherit',
}
const TICKET_STATUS_KEY = {
  todo: 'ticket.status.todo',
  progress: 'ticket.status.progress',
  review: 'ticket.status.review',
  done: 'ticket.status.done',
} as const

function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={label}>{name}</span>
      {children}
    </label>
  )
}

/** 고른 노드의 속성(시안 4.11절 오른쪽 패널). 종류마다 필드가 다르다. */
export function Properties(p: Props) {
  const { t } = useI18n()
  const n = p.node
  const c = n.config
  const eligible = reviewSources(p, n.id)
  // 치는 동안의 글을 그대로 둔다. 바로 나눠 되돌려 쓰면 끝에 친 쉼표가 사라져 선택지를 더할 수 없다.
  const [options, setOptions] = useState(() => (Array.isArray(c.options) ? c.options.join(', ') : ''))
  const reviewIds = Array.isArray(c.reviewTargets)
    ? c.reviewTargets.filter((v): v is string => typeof v === 'string')
    : []
  const pinned = c.workspace as { hostId: string; worktreeId: string } | undefined
  const selected = p.spaces?.findIndex((s) => s.hostId === pinned?.hostId && s.worktreeId === pinned?.worktreeId) ?? -1
  const str = (k: string) => (typeof c[k] === 'string' ? (c[k] as string) : '')
  const num = (k: string) => (typeof c[k] === 'number' ? String(c[k]) : '')
  const set = (k: string, v: unknown) => p.onConfig({ ...c, [k]: v })
  const text = (k: string, name: string) => (
    <Field name={name}>
      <input aria-label={name} value={str(k)} onChange={(e) => set(k, e.target.value)} style={box} />
    </Field>
  )
  const number = (k: string, name: string, min = 0, placeholder?: string) => (
    <Field name={name}>
      <input
        aria-label={name}
        type="number"
        min={min}
        placeholder={placeholder}
        value={num(k)}
        onChange={(e) => set(k, e.target.value === '' ? undefined : Number(e.target.value))}
        style={box}
      />
    </Field>
  )
  const longText = (k: string, name: string) => (
    <Field name={name}>
      <textarea aria-label={name} rows={5} value={str(k)} onChange={(e) => set(k, e.target.value)} style={area} />
    </Field>
  )
  const whoSelect = (withPrevious: boolean) => (
    <Field name={t('wf.who')}>
      <select aria-label={t('wf.who')} value={str('who')} onChange={(e) => set('who', e.target.value)} style={box}>
        {withPrevious && <option value="previous">{t('wf.who.previous')}</option>}
        <option value="assignee">{t('wf.who.assignee')}</option>
        <option value="lead">{t('wf.who.lead')}</option>
        <Targets teams={p.teams ?? []} members={p.members} />
      </select>
    </Field>
  )
  const statusSelect = (k: string, name: string, any: boolean) => (
    <Field name={name}>
      <select aria-label={name} value={str(k)} onChange={(e) => set(k, e.target.value || undefined)} style={box}>
        {any && <option value="">{t('wf.anyStatus')}</option>}
        {TICKET_STATUSES.map((s) => (
          <option key={s} value={s}>
            {t(TICKET_STATUS_KEY[s])}
          </option>
        ))}
      </select>
    </Field>
  )

  const fields = (): ReactNode => {
    switch (n.kind) {
      case 'trigger.ticket':
        return (
          <>
            <Field name={t('wf.event')}>
              <select
                aria-label={t('wf.event')}
                value={str('event') || 'status'}
                onChange={(e) => set('event', e.target.value)}
                style={box}
              >
                {(['created', 'status', 'assigned'] as const).map((ev) => (
                  <option key={ev} value={ev}>
                    {t(`wf.event.${ev}`)}
                  </option>
                ))}
              </select>
            </Field>
            {statusSelect('status', t('wf.status'), true)}
            {text('tag', t('wf.tag'))}
            {p.scope === 'team' && (
              <Field name={t('wf.assignedTo')}>
                <select
                  aria-label={t('wf.assignedTo')}
                  value={str('memberId')}
                  onChange={(e) => set('memberId', e.target.value || undefined)}
                  style={box}
                >
                  <option value="">{t('wf.anyone')}</option>
                  {p.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </>
        )
      case 'trigger.schedule':
        return (
          <>
            <Field name={t('wf.daily')}>
              <input
                aria-label={t('wf.daily')}
                type="time"
                value={str('daily')}
                onChange={(e) => set('daily', e.target.value || undefined)}
                style={box}
              />
            </Field>
            {number('everyMinutes', t('wf.everyMinutes'), 1)}
          </>
        )
      case 'agent.assign':
      case 'agent.review':
      case 'agent.lead':
        return (
          <>
            {whoSelect(false)}
            <label style={{ display: 'flex', gap: 6, fontSize: 12, alignItems: 'center' }}>
              <input
                type="checkbox"
                checked={c.chatOnly === true}
                onChange={(e) => p.onConfig({ ...c, chatOnly: e.target.checked, reviewTargets: undefined })}
              />
              {t('wf.chatOnly')}
            </label>
            {c.chatOnly !== true && (
              <Field name="실행 워크트리">
                <select
                  aria-label="실행 워크트리"
                  style={box}
                  value={pinned ? selected : -2}
                  onChange={(e) => {
                    const s = p.spaces?.[Number(e.target.value)]
                    p.onConfig({
                      ...c,
                      chatOnly: false,
                      workspace: s ? { hostId: s.hostId, worktreeId: s.worktreeId } : undefined,
                    })
                  }}
                >
                  <option value={-2}>팀 기본 스페이스</option>
                  {pinned && selected < 0 && (
                    <option disabled value={-1}>
                      연결 끊김 · {pinned.worktreeId}
                    </option>
                  )}
                  {p.spaces?.map((s, i) => (
                    <option key={i} value={i}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <small>채팅에서 실행할 때는 승인 화면에서 선택한 워크트리를 모든 작업 단계에 사용합니다.</small>
              </Field>
            )}
            {c.chatOnly !== true && (eligible.length > 0 || reviewIds.length > 0) && (
              <Field name="검수 실패 시 수정 담당 단계">
                {[
                  ...eligible,
                  ...reviewIds
                    .filter((id) => !eligible.some((o) => o.id === id))
                    .map((id) => ({ id, title: '연결이 끊긴 단계 · ' + id })),
                ].map((src) => (
                  <label key={src.id} style={{ display: 'flex', gap: 6, fontSize: 12, alignItems: 'center' }}>
                    <input
                      type="checkbox"
                      checked={reviewIds.includes(src.id)}
                      onChange={(e) => {
                        const next = e.target.checked ? [...reviewIds, src.id] : reviewIds.filter((id) => id !== src.id)
                        p.onConfig({ ...c, chatOnly: false, reviewTargets: next.length ? next : undefined })
                      }}
                    />
                    {src.title}
                  </label>
                ))}
                <small>
                  {reviewIds.length
                    ? '검수자가 선택한 담당 단계부터 다시 실행합니다. 최대 ' +
                      REWORK_LIMIT +
                      '회 수정하며, 통과해야 다음 단계로 넘어갑니다.'
                    : '수정 담당 단계를 선택하면 이 단계에서 검수합니다.'}
                </small>
              </Field>
            )}
            {longText('instructions', t('wf.instructions'))}
            {number('timeoutMin', t('wf.timeout'), 1, '30')}
          </>
        )
      case 'action.git':
        return (
          <>
            {whoSelect(true)}
            {text('message', t('wf.commitMessage'))}
          </>
        )
      case 'action.pr':
        return (
          <>
            {whoSelect(true)}
            {text('base', t('wf.base'))}
          </>
        )
      case 'action.shell':
        return (
          <>
            {whoSelect(true)}
            {text('command', t('wf.command'))}
          </>
        )
      case 'flow.condition':
        return (
          <>
            <Field name={t('wf.field')}>
              <select
                aria-label={t('wf.field')}
                value={str('field') || 'tag'}
                onChange={(e) => set('field', e.target.value)}
                style={box}
              >
                <option value="tag">{t('wf.tag')}</option>
                <option value="status">{t('wf.status')}</option>
              </select>
            </Field>
            {text('equals', t('wf.equals'))}
          </>
        )
      case 'flow.loop':
        return number('max', t('wf.times'), 1)
      case 'flow.wait':
        return number('seconds', t('wf.seconds'))
      case 'human.check':
        return longText('prompt', t('wf.prompt'))
      case 'human.ask':
        return (
          <>
            {longText('prompt', t('wf.prompt'))}
            <Field name={t('wf.options')}>
              <input
                aria-label={t('wf.options')}
                value={options}
                onChange={(e) => {
                  setOptions(e.target.value)
                  set(
                    'options',
                    e.target.value
                      .split(',')
                      .map((x) => x.trim())
                      .filter(Boolean),
                  )
                }}
                style={box}
              />
            </Field>
          </>
        )
      case 'action.status':
        return statusSelect('status', t('wf.moveTo'), false)
      case 'action.notify':
        return text('text', t('wf.message'))
      case 'action.http':
        return text('url', t('wf.url'))
      case 'action.video':
        return (
          <>
            {text('episode', t('wf.episode'))}
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={c.final === true} onChange={(e) => set('final', e.target.checked)} />
              {t('wf.videoFinal')}
            </label>
            {number('timeoutMin', t('wf.timeout'), 1, '60')}
          </>
        )
      default:
        return null
    }
  }

  const outs = p.edges.filter((e) => e.from === n.id)
  const targets = p.nodes.filter((x) => x.id !== n.id && !outs.some((e) => e.to === x.id))
  const branches = outcomes(n)
  const title = (id: string) => p.nodes.find((x) => x.id === id)?.title ?? id

  return (
    <aside
      aria-label={t('wf.properties')}
      style={{
        flex: '0 0 300px',
        boxSizing: 'border-box',
        borderLeft: '1px solid var(--line)',
        background: 'var(--panel)',
        padding: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        overflowY: 'auto',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span
          style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          {n.title}
        </span>
        <span
          style={{
            fontSize: 11,
            padding: '1px 8px',
            borderRadius: 999,
            background: 'var(--taggray)',
            color: 'var(--text4)',
            whiteSpace: 'nowrap',
          }}
        >
          {t(`wf.group.${nodeGroup(n.kind)}` as MessageKey)}
        </span>
      </div>
      <Field name={t('wf.title')}>
        <input
          aria-label={t('wf.title')}
          value={n.title}
          maxLength={80}
          onChange={(e) => p.onPatch({ title: e.target.value })}
          style={box}
        />
      </Field>
      <Field name={t('wf.description')}>
        <input
          aria-label={t('wf.description')}
          value={n.sub}
          maxLength={160}
          onChange={(e) => p.onPatch({ sub: e.target.value })}
          style={box}
        />
      </Field>
      {fields()}
      {branches.length > 0 && (
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>
          {t('wf.branchesHint', { names: branches.map((b) => branchLabel(t, n, b)).join(' · ') })}
        </span>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={label}>{t('wf.next')}</span>
        {outs.map((e) => (
          <div key={e.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              → {title(e.to)}
            </span>
            {branches.length > 0 && (
              <select
                aria-label={t('wf.branchLabel')}
                value={e.label ?? ''}
                onChange={(ev) => p.onEdgeLabel(e.id, ev.target.value)}
                style={{ ...box, width: 96 }}
              >
                <option value="" />
                {branches.map((b) => (
                  <option key={b} value={b}>
                    {branchLabel(t, n, b)}
                  </option>
                ))}
              </select>
            )}
            <button
              aria-label={t('wf.removeEdge')}
              title={t('wf.removeEdge')}
              onClick={() => p.onRemoveEdge(e.id)}
              style={{ width: 24, height: 24, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <CloseIcon size={12} />
            </button>
          </div>
        ))}
        <select
          aria-label={t('wf.connectTo')}
          value=""
          onChange={(e) => e.target.value && p.onConnect(e.target.value)}
          style={box}
        >
          <option value="">{t('wf.pick')}</option>
          {targets.map((x) => (
            <option key={x.id} value={x.id}>
              {x.title}
            </option>
          ))}
        </select>
      </div>
      <button
        onClick={p.onDelete}
        style={{
          height: 32,
          borderRadius: 8,
          border: '1px solid var(--line2)',
          color: 'var(--redtext)',
          fontSize: 12.5,
          marginTop: 'auto',
        }}
      >
        {t('wf.deleteStep')}
      </button>
    </aside>
  )
}
