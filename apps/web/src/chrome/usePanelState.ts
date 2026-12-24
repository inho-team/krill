import { useState } from 'react'
import type { WorktreeRef } from '../api/store.js'
import { useKept } from '../git/kept.js'
import type { Side } from './panel-widths.js'
import type { Tool } from './panel-routing.js'

const key = 'pitter.panels.v1'
function read() {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<Side, unknown>
    return { left: value.left === true, right: value.right === true }
  } catch {
    return { left: false, right: false }
  }
}

export function usePanelState(owner: object, selected: WorktreeRef | undefined) {
  const [collapsed, setCollapsed] = useState(read)
  const [global, setGlobal] = useState(false)
  const [preferred, remember] = useKept<Tool>(owner, selected, 'tool', selected ? 'files' : 'tickets')
  const rightTab = global ? 'tickets' : preferred
  function pick(tool: Tool) {
    setGlobal(tool === 'tickets')
    if (tool !== 'tickets') remember(tool)
  }
  function fold(side: Side, value: boolean) {
    const next = { ...collapsed, [side]: value }
    setCollapsed(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      /* 저장이 막혀도 현재 창에서는 동작한다. */
    }
  }
  return { rightTab, pick, collapsed, fold }
}
