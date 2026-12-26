import type { ReactNode } from 'react'

/** Panel tab row (h40): text tabs with a 2px underline (section 7.1 item 1: different from the center session tabs). */
export function PanelTabs<T extends string>({
  tabs,
  active,
  onPick,
  right,
}: {
  tabs: { id: T; label: string; count?: number | string; countColor?: string }[]
  active: T
  onPick(id: T): void
  right?: ReactNode
}) {
  return (
    <div
      role="tablist"
      style={{
        boxSizing: 'content-box',
        flex: 'none',
        display: 'flex',
        alignItems: 'stretch',
        gap: 4,
        height: 40,
        padding: '0 12px 0 10px',
        borderBottom: '1px solid var(--line)',
      }}
    >
      {tabs.map((tab) => {
        const on = tab.id === active
        return (
          <button
            key={tab.id}
            role="tab"
            aria-selected={on}
            onClick={() => onPick(tab.id)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '0 10px',
              fontSize: 'calc(var(--app-size, 13px) - 0.5px)',
              fontWeight: 600,
              borderBottom: `2px solid ${on ? 'var(--accent)' : 'transparent'}`,
              color: on ? 'var(--text)' : 'var(--muted)',
            }}
          >
            {tab.label}
            {tab.count !== undefined && (
              <span
                style={{ fontSize: 11, fontWeight: 500, color: tab.countColor ?? 'var(--muted)', whiteSpace: 'nowrap' }}
              >
                {tab.count}
              </span>
            )}
          </button>
        )
      })}
      <span style={{ flex: 1 }} />
      {right}
    </div>
  )
}

export function NextBundle({ body }: { body: string }) {
  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        padding: 24,
        textAlign: 'center',
        color: 'var(--muted)',
      }}
    >
      <span className="lbl">{body}</span>
    </div>
  )
}
