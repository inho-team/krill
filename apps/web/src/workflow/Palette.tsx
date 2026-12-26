import { NODE_GROUPS, NODE_KINDS, type NodeKind } from '@pitter/protocol'
import { useState } from 'react'
import type { MessageKey } from '../i18n/en.js'
import { useI18n } from '../i18n/index.js'
import { GROUP_COLOR } from './kinds.js'

export const VARIABLES = [
  ['{{ticket.key}}', 'wf.var.key'],
  ['{{ticket.title}}', 'wf.var.title'],
  ['{{ticket.body}}', 'wf.var.body'],
  ['{{ticket.status}}', 'wf.var.status'],
  ['{{ticket.tag}}', 'wf.var.tag'],
] as const

type Props = {
  onAdd(kind: NodeKind): void
  /** Inserts a variable into the selected node (undefined without a selected node). */
  onVariable?: (v: string) => void
}

/** The left palette (width 210, mockup section 4.11). Nodes/Variables tabs. Press a node to add it, or drag it onto the canvas. */
export function Palette({ onAdd, onVariable }: Props) {
  const { t } = useI18n()
  const [tab, setTab] = useState<'nodes' | 'vars'>('nodes')
  const tabBtn = (on: boolean) =>
    ({
      flex: 1,
      height: 28,
      borderRadius: 7,
      fontSize: 12,
      fontWeight: 600,
      background: on ? 'var(--active)' : 'transparent',
      color: on ? 'var(--text)' : 'var(--text4)',
    }) as const
  return (
    <nav
      aria-label={t('wf.nodes')}
      style={{
        flex: '0 0 210px',
        boxSizing: 'border-box',
        borderRight: '1px solid var(--line)',
        background: 'var(--panel)',
        padding: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        overflowY: 'auto',
      }}
    >
      <div style={{ display: 'flex', gap: 4, padding: 3, borderRadius: 9, border: '1px solid var(--line2)' }}>
        <button aria-pressed={tab === 'nodes'} onClick={() => setTab('nodes')} style={tabBtn(tab === 'nodes')}>
          {t('wf.nodes')}
        </button>
        <button aria-pressed={tab === 'vars'} onClick={() => setTab('vars')} style={tabBtn(tab === 'vars')}>
          {t('wf.variables')}
        </button>
      </div>
      {tab === 'nodes' &&
        NODE_GROUPS.map((g) => (
          <div key={g} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text4)', padding: '4px 6px' }}>
              {t(`wf.group.${g}` as MessageKey)}
            </span>
            {NODE_KINDS.filter((k) => k.group === g).map((k) => {
              const name = t(`wf.kind.${k.kind}` as MessageKey)
              return (
                <button
                  key={k.kind}
                  aria-label={t('wf.add', { kind: name })}
                  title={k.runnable ? name : `${name} · ${t('wf.comingSoon')}`}
                  disabled={!k.runnable}
                  draggable={k.runnable}
                  onDragStart={(e) => e.dataTransfer.setData('application/x-pitter-node', k.kind)}
                  onClick={() => onAdd(k.kind)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    height: 30,
                    padding: '0 8px',
                    borderRadius: 7,
                    fontSize: 12.5,
                    color: k.runnable ? 'var(--text2)' : 'var(--muted3)',
                    textAlign: 'left',
                    cursor: k.runnable ? 'grab' : 'not-allowed',
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{ width: 8, height: 8, borderRadius: 3, flex: 'none', background: GROUP_COLOR[g] }}
                  />
                  <span
                    style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {name}
                  </span>
                  {!k.runnable && <span style={{ fontSize: 10.5 }}>{t('wf.comingSoon')}</span>}
                </button>
              )
            })}
          </div>
        ))}
      {tab === 'vars' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('wf.varsHint')}</span>
          {VARIABLES.map(([v, key]) => (
            <button
              key={v}
              title={t('wf.insertVar')}
              disabled={!onVariable}
              onClick={() => onVariable?.(v)}
              style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 3, textAlign: 'left' }}
            >
              <span
                style={{
                  height: 22,
                  lineHeight: '22px',
                  padding: '0 7px',
                  borderRadius: 6,
                  fontFamily: 'var(--mono, monospace)',
                  fontSize: 10.5,
                  background: 'var(--tagpurple)',
                  color: 'var(--purple)',
                }}
              >
                {v}
              </span>
              <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>{t(key)}</span>
            </button>
          ))}
        </div>
      )}
    </nav>
  )
}
