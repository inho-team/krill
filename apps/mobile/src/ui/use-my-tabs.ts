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

/** 컴퓨터의 내 탭. 관리 잠금을 풀어 두지 않았으면 이 폰이 쓰는 탭만 들어 있다. */
export function useMyTabs() {
  return useReading<MyTabs, BrowserMine>(
    'all',
    useMyTabsApi(),
    (x) => x.list(unlock.token()),
    'browser.changed',
    (e) => tabProblem(t, e),
  )
}
