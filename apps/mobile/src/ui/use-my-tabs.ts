import type { BrowserMine } from '@pitter/protocol'
import { useMemo } from 'react'
import { myTabs, type MyTabs } from '../connection/my-tabs'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { unlock } from '../state/admin'
import { tabProblem } from '../state/my-tabs'
import { useReading } from './use-reading'

export function useMyTabsApi(): MyTabs | undefined {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  return useMemo(() => (c ? myTabs(fetch, c) : undefined), [c])
}

/** My tabs on the computer. Without the admin lock open, it holds only the tabs this phone is using. */
export function useMyTabs() {
  return useReading<MyTabs, BrowserMine>(
    'all',
    useMyTabsApi(),
    (x) => x.list(unlock.token()),
    'browser.changed',
    (e) => tabProblem(t, e),
  )
}
