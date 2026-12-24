import {
  unrunnable,
  type Member,
  type NodeKind,
  type Team,
  type Workflow,
  type WorkflowEdge,
  type WorkflowInput,
  type WorkflowNode,
  type WorkflowRun,
  type WorkflowScope,
} from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { MessageKey } from '../i18n/en.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import { Canvas, type Selection } from './Canvas.js'
import { RUNNABLE, newNode, outcomes } from './kinds.js'
import { Palette } from './Palette.js'
import { Properties } from './Properties.js'
import { RunsBar } from './RunsBar.js'

type Props = {
  workflow: Workflow
  runs: WorkflowRun[]
  teams: Team[]
  members: Member[]
  onSave(input: WorkflowInput): Promise<void>
  onOn(on: boolean): Promise<void>
  onRun(): Promise<void>
  onDecide(runId: string, option: string): Promise<void>
  onCancelRun(runId: string): Promise<void>
  /** 범위·주인을 바꾼다(그 주인의 워크플로우를 연다). */
  onOwner(scope: WorkflowScope, ownerId: string): void
  onClose(): void
}

type Draft = Pick<Workflow, 'name' | 'nodes' | 'edges'>

/** 이 실행 기록 중 처음 고를 것: 결정을 기다리는 것, 없으면 가장 새것. */
function firstRun(runs: WorkflowRun[]): string | undefined {
  return (runs.find((r) => r.need) ?? [...runs].sort((a, b) => b.number - a.number)[0])?.id
}

/**
 * 워크플로우 편집기(시안 4.11·4.12절). 전체 화면 오버레이 z 46.
 * 고치기 전에는 서버 값을 그대로 보이고, 고치면 사본(draft)을 든다. 저장하면 사본을 버린다.
 */
export function WorkflowEditor(p: Props) {
  const { t } = useI18n()
  const wf = p.workflow
  const [draft, setDraft] = useState<Draft | null>(null)
  const [selection, setSelection] = useState<Selection>(null)
  const [runId, setRunId] = useState<string | undefined>()
  // 고친 채 떠나려 할 때 Discard를 누르면 할 일(닫기·소유자 바꾸기).
  const [leave, setLeave] = useState<(() => void) | null>(null)
  const [busy, setBusy] = useState(false)
  const cur: Draft = draft ?? { name: wf.name, nodes: wf.nodes, edges: wf.edges }
  const dirty = draft !== null
  const runs = p.runs.filter((r) => r.workflowId === wf.id)
  const shownRun = runs.find((r) => r.id === runId) ?? runs.find((r) => r.id === firstRun(runs))
  const blocked = unrunnable(wf)
  const blockedNow = unrunnable(cur)

  const edit = (f: (d: Draft) => Draft) => {
    setLeave(null)
    setDraft((d) => f(d ?? { name: wf.name, nodes: wf.nodes, edges: wf.edges }))
  }
  const patchNode = (id: string, patch: Partial<WorkflowNode>) =>
    edit((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }))
  const addNode = (kind: NodeKind, at?: { x: number; y: number }) => {
    if (!RUNNABLE.has(kind)) return
    const n = newNode(kind, t(`wf.kind.${kind}` as MessageKey), cur.nodes, at)
    edit((d) => ({ ...d, nodes: [...d.nodes, n] }))
    setSelection({ node: n.id })
  }
  const connect = (from: string, to: string) => {
    if (from === to || cur.edges.some((e) => e.from === from && e.to === to)) return
    const src = cur.nodes.find((n) => n.id === from)
    const used = new Set(cur.edges.filter((e) => e.from === from).map((e) => e.label))
    const label = src ? outcomes(src).find((o) => !used.has(o)) : undefined
    let i = cur.edges.length + 1
    while (cur.edges.some((e) => e.id === `e${i}`)) i++
    const edge: WorkflowEdge = { id: `e${i}`, from, to, ...(label ? { label } : {}) }
    edit((d) => ({ ...d, edges: [...d.edges, edge] }))
  }
  const removeNode = (id: string) => {
    edit((d) => ({
      ...d,
      nodes: d.nodes.filter((n) => n.id !== id),
      edges: d.edges.filter((e) => e.from !== id && e.to !== id),
    }))
    setSelection(null)
  }
  const removeEdge = (id: string) => {
    edit((d) => ({ ...d, edges: d.edges.filter((e) => e.id !== id) }))
    setSelection(null)
  }
  /** 고친 내용이 있으면 바로 하지 않고 Discard를 보여 준다. */
  const guard = (go: () => void) => (dirty && !leave ? setLeave(() => go) : go())
  const close = () => guard(p.onClose)
  const owner = (scope: WorkflowScope, id: string) => guard(() => p.onOwner(scope, id))
  const save = () => {
    setBusy(true)
    p.onSave({ name: cur.name.trim() || wf.name, nodes: cur.nodes, edges: cur.edges }).then(
      () => {
        setDraft(null)
        setBusy(false)
      },
      () => setBusy(false),
    )
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest?.('input, textarea, select')
      if (e.key === 'Escape') close()
      else if ((e.key === 'Delete' || e.key === 'Backspace') && !typing && selection) {
        if ('node' in selection) removeNode(selection.node)
        else removeEdge(selection.edge)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const node = selection && 'node' in selection ? cur.nodes.find((n) => n.id === selection.node) : undefined
  const edge = selection && 'edge' in selection ? cur.edges.find((e) => e.id === selection.edge) : undefined
  const team = wf.scope === 'team' ? p.teams.find((x) => x.id === wf.ownerId) : undefined
  const owners = wf.scope === 'team' ? p.teams.map((x) => ({ id: x.id, name: x.name })) : p.members
  const toScope = (scope: WorkflowScope) => {
    if (scope === wf.scope) return
    if (scope === 'member') {
      const id = team?.leadId ?? team?.memberIds[0] ?? p.members[0]?.id
      if (id) owner('member', id)
    } else {
      const id = p.teams.find((x) => x.memberIds.includes(wf.ownerId))?.id ?? p.teams[0]?.id
      if (id) owner('team', id)
    }
  }
  const insertVar = (v: string) => {
    if (!node) return
    const k = ['instructions', 'text', 'prompt', 'command', 'message'].find((x) => typeof node.config[x] === 'string')
    if (k) patchNode(node.id, { config: { ...node.config, [k]: `${String(node.config[k])}${v}` } })
  }
  const seg = (on: boolean) =>
    ({
      height: 28,
      padding: '0 12px',
      borderRadius: 7,
      fontSize: 12.5,
      background: on ? 'var(--active)' : 'transparent',
      color: on ? 'var(--text)' : 'var(--text4)',
    }) as const
  const btn = {
    height: 32,
    padding: '0 12px',
    borderRadius: 8,
    fontSize: 12.5,
    border: '1px solid var(--line2)',
  } as const

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={cur.name}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 46,
        padding:
          'env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)',
        background: 'var(--bg)',
        display: 'flex',
        flexDirection: 'column',
        color: 'var(--text)',
      }}
    >
      <header
        className="titlebar"
        style={{
          height: 40,
          flex: 'none',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          borderBottom: '1px solid var(--line)',
          background: 'var(--panel)',
        }}
      >
        <button
          aria-label={t('wf.close')}
          title={t('wf.close')}
          onClick={close}
          style={{
            width: 32,
            height: 32,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 8,
          }}
        >
          <CloseIcon size={16} />
        </button>
        <div style={{ display: 'flex', gap: 2, padding: 3, borderRadius: 9, border: '1px solid var(--line2)' }}>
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
        <select
          aria-label={t('wf.owner')}
          value={wf.ownerId}
          onChange={(e) => owner(wf.scope, e.target.value)}
          style={{ ...btn, background: 'var(--bg)', color: 'var(--text)' }}
        >
          {owners.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
        <input
          aria-label={t('wf.name')}
          value={cur.name}
          maxLength={64}
          onChange={(e) => edit((d) => ({ ...d, name: e.target.value }))}
          style={{ ...btn, width: 220, background: 'var(--bg)', color: 'var(--text)', fontWeight: 600 }}
        />
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
          <input
            type="checkbox"
            aria-label={t('wf.on')}
            checked={wf.on}
            disabled={blocked.length > 0 && !wf.on}
            onChange={(e) => void p.onOn(e.target.checked).catch(() => {})}
          />
          {t('wf.on')}
        </label>
        {blockedNow.length > 0 && (
          <span style={{ fontSize: 12, color: 'var(--redtext)' }}>
            {t('wf.notAvailable', { names: blockedNow.map((n) => n.title).join(', ') })}
          </span>
        )}
        <span style={{ flex: 1 }} />
        {leave && (
          <button onClick={leave} style={{ ...btn, color: 'var(--redtext)' }}>
            {t('wf.discard')}
          </button>
        )}
        <button
          onClick={() => void p.onRun().catch(() => {})}
          disabled={dirty || blocked.length > 0}
          title={dirty ? t('wf.saveFirst') : undefined}
          style={btn}
        >
          {t('wf.testRun')}
        </button>
        <button
          onClick={save}
          disabled={!dirty || busy}
          style={{ ...btn, border: 'none', background: 'var(--accent)', color: '#1A1A1A', fontWeight: 600 }}
        >
          {t('wf.save')}
        </button>
      </header>
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <Palette onAdd={(k) => addNode(k)} {...(node ? { onVariable: insertVar } : {})} />
        <Canvas
          nodes={cur.nodes}
          edges={cur.edges}
          members={p.members}
          steps={shownRun?.steps ?? {}}
          selection={selection}
          onSelect={setSelection}
          onMove={(id, x, y) => patchNode(id, { x, y })}
          onConnect={connect}
          onDropKind={(k, x, y) => addNode(k as NodeKind, { x, y })}
        />
        {node && (
          <Properties
            key={node.id}
            node={node}
            nodes={cur.nodes}
            edges={cur.edges}
            members={p.members}
            scope={wf.scope}
            onPatch={(patch) => patchNode(node.id, patch)}
            onConfig={(config) => patchNode(node.id, { config })}
            onConnect={(to) => connect(node.id, to)}
            onEdgeLabel={(id, label) =>
              edit((d) => ({
                ...d,
                edges: d.edges.map((e) => {
                  if (e.id !== id) return e
                  const { label: _old, ...rest } = e
                  return label ? { ...rest, label } : rest
                }),
              }))
            }
            onRemoveEdge={removeEdge}
            onDelete={() => removeNode(node.id)}
          />
        )}
        {edge && (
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
              gap: 12,
              fontSize: 13,
            }}
          >
            <span style={{ fontWeight: 600 }}>
              {t('wf.edge', {
                from: cur.nodes.find((n) => n.id === edge.from)?.title ?? edge.from,
                to: cur.nodes.find((n) => n.id === edge.to)?.title ?? edge.to,
              })}
            </span>
            {edge.label && <span style={{ color: 'var(--muted)' }}>{edge.label}</span>}
            <button onClick={() => removeEdge(edge.id)} style={{ ...btn, color: 'var(--redtext)' }}>
              {t('wf.removeEdge')}
            </button>
          </aside>
        )}
      </div>
      <RunsBar
        runs={runs}
        {...(shownRun ? { selected: shownRun.id } : {})}
        onSelect={setRunId}
        onDecide={(id, o) => void p.onDecide(id, o).catch(() => {})}
        onCancel={(id) => void p.onCancelRun(id).catch(() => {})}
      />
    </div>
  )
}
