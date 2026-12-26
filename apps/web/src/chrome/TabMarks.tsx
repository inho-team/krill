import type { AgentStatus, Connection } from '@pitter/protocol'
import type { Tab } from '../api/store.js'
import '../connections/connections.css'
import { useI18n } from '../i18n/index.js'

export function dotColor(status: AgentStatus | undefined): string | undefined {
  if (status === 'attention') return '#F2685E'
  if (status === 'working') return 'var(--hash)'
  return undefined
}

/** Marks after the tab name: chosen color, agent state or bell, unsaved, number of split panes. */
export function TabMarks(p: {
  tab: Tab
  /** For an SSH tab, its connection. */
  server?: Connection | undefined
  status: AgentStatus | undefined
  bell: boolean | undefined
  unsaved: boolean
}) {
  const { t } = useI18n()
  const { tab } = p
  const dot = dotColor(p.status)
  const color = tab.color ?? p.server?.color
  return (
    <>
      {p.server?.production && <span className="cn-prod">{t('ssh.productionShort')}</span>}
      {color && <span data-tab-color className="tab-color" style={{ background: color }} />}
      {dot && (
        <span data-dot={p.status} style={{ width: 6, height: 6, flex: 'none', borderRadius: '50%', background: dot }} />
      )}
      {p.bell && !dot && (
        <span
          role="img"
          aria-label={t('tabs.bell')}
          title={t('tabs.bell')}
          style={{ width: 6, height: 6, flex: 'none', borderRadius: '50%', background: 'var(--accent)' }}
        />
      )}
      {tab.kind === 'scene' && tab.fresh && (
        <span
          role="img"
          aria-label={t('scene.fresh')}
          title={t('scene.fresh')}
          style={{ width: 6, height: 6, flex: 'none', borderRadius: '50%', background: 'var(--accent)' }}
        />
      )}
      {p.unsaved && (
        <span
          role="img"
          aria-label={t('file.unsaved')}
          title={t('file.unsaved')}
          style={{ width: 7, height: 7, flex: 'none', borderRadius: '50%', background: 'var(--text3)' }}
        />
      )}
      {tab.kind === 'terminal' && tab.panes.length > 1 && (
        <span style={{ fontSize: 11, color: 'var(--muted)' }}>{tab.panes.length}</span>
      )}
    </>
  )
}
