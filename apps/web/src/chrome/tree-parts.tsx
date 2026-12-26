import { useCallback, useState, type KeyboardEvent } from 'react'

const KEY = 'pitter.spacesClosed'

function load(): Set<string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return new Set(Array.isArray(v) ? v.filter((k) => typeof k === 'string') : [])
  } catch {
    return new Set()
  }
}

/** Collapsed rows. Remembered on this device. */
export function useClosedRows() {
  const [closed, setClosed] = useState(load)
  const change = useCallback((keys: string[], value?: boolean) => {
    setClosed((old) => {
      const next = new Set(old)
      for (const k of keys) {
        if (value ?? !next.has(k)) next.add(k)
        else next.delete(k)
      }
      try {
        localStorage.setItem(KEY, JSON.stringify([...next]))
      } catch {
        // Still collapses in this window even if it cannot be saved.
      }
      return next
    })
  }, [])
  return { closed, toggle: (k: string) => change([k]), change }
}

/** The connector lines before a row. `rails` says for each ancestor level whether its line continues down; `last` says whether this is the last sibling. */
export type Guide = { rails: boolean[]; last: boolean }

/** The lines to pass to the next level. */
export const under = (g: Guide): boolean[] => [...g.rails, !g.last]

const STEP = 18
/** Deeper children stop indenting so their names stay visible. */
const MAX_STEPS = 4

export function Guides({ rails, last }: Guide) {
  const cells = [...rails.slice(0, MAX_STEPS - 1), !last]
  return (
    <span
      aria-hidden
      data-depth={rails.length + 1}
      style={{ alignSelf: 'stretch', flex: 'none', display: 'flex', marginLeft: 8 }}
    >
      {cells.map((on, i) => {
        const elbow = i === cells.length - 1
        return (
          <span key={i} style={{ position: 'relative', width: STEP }}>
            {(on || elbow) && (
              // Extends across the 2px gap between rows.
              <span
                style={{
                  position: 'absolute',
                  left: 4,
                  top: -2,
                  bottom: on ? 0 : '50%',
                  borderLeft: '1px solid var(--line4)',
                }}
              />
            )}
            {elbow && (
              <span
                style={{ position: 'absolute', left: 4, right: 3, top: '50%', borderTop: '1px solid var(--line4)' }}
              />
            )}
          </span>
        )
      })}
    </span>
  )
}

/** Attached to a row's main button. Collapsible rows also pass `open` and a collapse name. */
export const navRow = (level: number, fold?: { key: string; open: boolean }) => ({
  'data-nav': level,
  ...(fold && { 'data-tree-fold': fold.key, 'data-open': fold.open }),
})

/** Arrow keys: up and down move, right expands or goes in, left collapses or goes to the parent. */
export function treeKeyDown(e: KeyboardEvent<HTMLElement>, toggle: (key: string) => void) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !(e.target instanceof HTMLElement)) return
  const at =
    e.target.closest<HTMLElement>('[data-nav]') ??
    e.target.closest('.row')?.querySelector<HTMLElement>('[data-nav]') ??
    undefined
  if (!at) return
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-nav]')]
  const i = rows.indexOf(at)
  const level = (el: HTMLElement) => Number(el.dataset.nav)
  const { treeFold: fold, open } = at.dataset
  let to: HTMLElement | undefined
  if (e.key === 'ArrowDown') to = rows[i + 1]
  else if (e.key === 'ArrowUp') to = rows[i - 1]
  else if (e.key === 'ArrowRight') {
    if (fold && open === 'false') toggle(fold)
    else if (rows[i + 1] && level(rows[i + 1]!) > level(at)) to = rows[i + 1]
  } else if (e.key === 'ArrowLeft') {
    if (fold && open === 'true') toggle(fold)
    else to = rows.slice(0, i).findLast((el) => level(el) < level(at))
  } else return
  e.preventDefault()
  to?.focus()
}
