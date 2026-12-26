import type { ReactNode } from 'react'
import './form.css'

/** A field with its label above the control. */
export function Field(p: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="ui-field">
      <span className="ui-label">{p.label}</span>
      {p.children}
      {p.hint && <span className="ui-hint">{p.hint}</span>}
    </label>
  )
}

/** A field that a label cannot wrap because it has several controls or a button in its label row. */
export function FieldGroup(p: {
  label: string
  aside?: ReactNode
  hint?: ReactNode
  /** Skips the group name when the only control names itself, so it is not read twice. */
  single?: boolean
  children: ReactNode
}) {
  return (
    <div className="ui-field" {...(p.single ? {} : { role: 'group', 'aria-label': p.label })}>
      <span className="ui-label">
        <span>{p.label}</span>
        {p.aside}
      </span>
      {p.children}
      {p.hint && <span className="ui-hint">{p.hint}</span>}
    </div>
  )
}

export function Section(p: { title: string; count?: string; hint?: string; children: ReactNode }) {
  return (
    <section className="ui-section">
      <header>
        <h3>
          {p.title}
          {p.count !== undefined && <small>{p.count}</small>}
        </h3>
        {p.hint && <p className="ui-hint">{p.hint}</p>}
      </header>
      {p.children}
    </section>
  )
}

export function Tabs<T extends string>(p: {
  label: string
  value: T
  tabs: { id: T; label: string; count?: number }[]
  /** Id of the panel the tabs control. */
  panel: string
  onPick(id: T): void
}) {
  const move = (from: number, to: number, bar: HTMLElement) => {
    const at = (to + p.tabs.length) % p.tabs.length
    if (at === from) return
    p.onPick(p.tabs[at]!.id)
    bar.querySelectorAll<HTMLElement>('[role=tab]')[at]?.focus()
  }
  return (
    <div className="ui-tabs" role="tablist" aria-label={p.label}>
      {p.tabs.map((tab, i) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.id === p.value}
          aria-controls={p.panel}
          tabIndex={tab.id === p.value ? 0 : -1}
          onClick={() => p.onPick(tab.id)}
          onKeyDown={(e) => {
            const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: p.tabs.length - 1 }[e.key]
            if (to === undefined) return
            e.preventDefault()
            move(i, to, e.currentTarget.parentElement!)
          }}
        >
          {tab.label}
          {!!tab.count && <small>{tab.count}</small>}
        </button>
      ))}
    </div>
  )
}
