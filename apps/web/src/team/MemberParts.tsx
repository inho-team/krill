export function Chip({ on, onClick, children }: { on: boolean; onClick(): void; children: string }) {
  return (
    <button
      aria-pressed={on}
      onClick={onClick}
      style={{
        height: 28,
        padding: '0 12px',
        borderRadius: 999,
        fontSize: 12.5,
        border: `1px solid ${on ? 'var(--accent)' : 'var(--line2)'}`,
        background: on ? 'var(--active)' : 'transparent',
        color: on ? 'var(--text)' : 'var(--text4)',
      }}
    >
      {children}
    </button>
  )
}

export function Seg<T extends string>(p: { label: string; value: T; options: [T, string][]; onPick(v: T): void }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 11, color: 'var(--muted)' }}>{p.label}</span>
      <div
        style={{
          display: 'flex',
          padding: 2,
          borderRadius: 8,
          background: 'var(--surface)',
          border: '1px solid var(--line2)',
        }}
      >
        {p.options.map(([v, label]) => (
          <button
            key={v}
            aria-pressed={v === p.value}
            onClick={() => p.onPick(v)}
            style={{
              flex: 1,
              height: 26,
              borderRadius: 6,
              fontSize: 12,
              background: v === p.value ? 'var(--active)' : 'transparent',
              color: v === p.value ? 'var(--text)' : 'var(--text4)',
              fontWeight: v === p.value ? 600 : 400,
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}
