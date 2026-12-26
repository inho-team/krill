import { BrandMark } from '../theme/BrandMark.js'
import { SidePanelIcon } from '../theme/icons.js'

/** The top row of the left sidebar: logo, app name, app version, collapse button. */
export function BrandRow(p: {
  showName?: boolean
  /** Left empty in a browser, where the app version is unknown. */
  version: string | undefined
  label: string
  onClose(): void
}) {
  return (
    <div className="titlebar-left">
      <BrandMark height={20} />
      {p.showName && (
        <span data-app-name style={{ minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap' }}>
          Pitter
        </span>
      )}
      {p.version && (
        <span
          data-app-version
          title={`v${p.version}`}
          style={{
            flex: 'none',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: 11.5,
            color: 'var(--muted)',
          }}
        >
          v{p.version}
        </span>
      )}
      <button className="fold-panel" onClick={p.onClose} aria-label={p.label} title={p.label}>
        <SidePanelIcon side="left" size={17} />
      </button>
    </div>
  )
}

/** The button that opens the drawer (44×40). Placed at both ends of the tab row. */
export function PanelButton({ side, label, onClick }: { side: 'left' | 'right'; label: string; onClick(): void }) {
  return (
    <button
      data-opener={side}
      aria-label={label}
      title={label}
      onClick={onClick}
      style={{
        width: 44,
        height: 40,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: 'var(--text3)',
      }}
    >
      <SidePanelIcon size={18} side={side} />
    </button>
  )
}
