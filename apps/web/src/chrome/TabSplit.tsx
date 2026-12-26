import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react'
import type { DropEdge } from '../terminal/pane-layout.js'
import { useI18n } from '../i18n/index.js'
import './tab-row.css'

const EDGES = [
  ['right', ArrowRight],
  ['left', ArrowLeft],
  ['bottom', ArrowDown],
  ['top', ArrowUp],
] as const

/** The "Move to split" row of the tab menu. Creates a new tab group on the chosen side. */
export function TabSplit({ onPick }: { onPick(edge: DropEdge): void }) {
  const { t } = useI18n()
  return (
    <div role="group" aria-label={t('tabs.moveToSplit')}>
      <div role="separator" style={{ height: 1, margin: '5px 4px', background: 'var(--line)' }} />
      <div className="tab-split">
        <span>{t('tabs.moveToSplit')}</span>
        {EDGES.map(([edge, Icon]) => (
          <button
            key={edge}
            role="menuitem"
            aria-label={t(`tabs.moveToSplit.${edge}`)}
            title={t(`tabs.moveToSplit.${edge}`)}
            onClick={() => onPick(edge)}
          >
            <Icon size={14} aria-hidden />
          </button>
        ))}
      </div>
    </div>
  )
}
