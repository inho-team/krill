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

/** 접은 줄. 이 기기에 기억한다. */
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
        // 저장하지 못해도 이번 창에서는 접힌다.
      }
      return next
    })
  }, [])
  return { closed, toggle: (k: string) => change([k]), change }
}

/** 줄 앞의 연결선. `rails`는 위 단계마다 선이 아래로 이어지는지, `last`는 형제 중 마지막인지. */
export type Guide = { rails: boolean[]; last: boolean }

/** 아래 단계에 넘길 선. */
export const under = (g: Guide): boolean[] => [...g.rails, !g.last]

const STEP = 18
/** 더 깊은 자식은 이름이 보이도록 들여쓰기를 멈춘다. */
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
              // 줄 사이 2px 틈까지 이어 그린다.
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

/** 줄의 으뜸 단추에 붙인다. 접을 수 있는 줄은 `open`과 접기 이름을 함께 준다. */
export const navRow = (level: number, fold?: { key: string; open: boolean }) => ({
  'data-nav': level,
  ...(fold && { 'data-tree-fold': fold.key, 'data-open': fold.open }),
})

/** 화살표 키: 위아래로 옮기고, 오른쪽은 펼치거나 안으로, 왼쪽은 접거나 부모로 간다. */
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
