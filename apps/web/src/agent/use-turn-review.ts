import { useState, useEffect } from 'react'
import type { AgentItem, PullRequest } from '@pitter/protocol'
import type { PitterStore } from '../api/store.js'
export function useTurnReview(
  store: PitterStore,
  hostId: string,
  worktreeId: string | undefined,
  reading: boolean,
  offline: boolean,
  items: AgentItem[],
) {
  const latestOpened = items.findLast((i) => i.activity?.opened?.length)?.activity?.opened?.at(-1)?.url
  const [review, setReview] = useState<{ host: string; tree: string; pr: PullRequest | null }>()
  useEffect(() => {
    if (!reading || offline || !latestOpened || !worktreeId) return
    let live = true
    void store.client.review
      .status(hostId, worktreeId, false)
      .then(({ pr }) => {
        if (live) setReview({ host: hostId, tree: worktreeId, pr })
      })
      .catch(() => {
        /* 제목을 읽지 못하면 생성 결과의 주소로 표시한다. */
      })
    return () => {
      live = false
    }
  }, [reading, offline, latestOpened, store, hostId, worktreeId])
  return review
}
