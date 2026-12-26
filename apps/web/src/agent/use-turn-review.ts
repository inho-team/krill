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
        /* If the title cannot be read, shows the address from the creation result. */
      })
    return () => {
      live = false
    }
  }, [reading, offline, latestOpened, store, hostId, worktreeId])
  return review
}
