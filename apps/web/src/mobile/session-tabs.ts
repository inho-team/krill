import { useMemo } from 'react'
import { usePitter, type PitterStore, type PaneTab } from '../api/store.js'

/** Tabs the phone layout handles. Channel tabs show only on wide screens and return when the window widens. */
export function useSessionTabs(store: PitterStore): PaneTab[] {
  const tabs = usePitter(store, (s) => s.tabs)
  return useMemo(() => tabs.filter((t): t is PaneTab => t.kind !== 'room'), [tabs])
}
