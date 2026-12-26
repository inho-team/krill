import type { GitAction, GitActionResult, GitStatus } from '@pitter/protocol'
import { useFocusEffect } from 'expo-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import { git, RequestFailed, type Git } from '../connection/api'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'

/** The route to this worktree's git. Absent if the registration was removed. */
export function useGit(hostId: string, worktreeId: string): Git | undefined {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  return useMemo(() => (c ? git(fetch, c, { hostId, worktreeId }) : undefined), [c, hostId, worktreeId])
}

/** Why a git request failed. */
export function gitProblem(e: unknown): string {
  if (!(e instanceof RequestFailed)) throw e
  if (e.code === 'outcome_unknown') return t('changes.unknown')
  if (e.reason === 'unreachable') return t('changes.offline')
  return t('changes.failed', { detail: e.detail ?? '' }).trim()
}

export type Changes = {
  status: GitStatus | undefined
  /** Reading for the first time. */
  loading: boolean
  problem: string
  reload(): void
  /** Sends an action and reads the state again. On failure, puts the reason in problem and returns undefined. */
  run(action: GitAction): Promise<{ result: GitActionResult; status: GitStatus | undefined } | undefined>
  /** The action being sent now. */
  busy: GitAction['op'] | undefined
}

/** Reads the change state and sends actions. Reads again each time the screen comes back. */
export function useChanges(source: Git | undefined): Changes {
  const [status, setStatus] = useState<GitStatus>()
  const [problem, setProblem] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<GitAction['op']>()
  const turn = useRef(0)
  const read = useCallback(async () => {
    if (!source) return undefined
    const mine = ++turn.current
    try {
      const next = await source.status()
      // Drop old replies that arrive late.
      if (mine === turn.current) {
        setStatus(next)
        setLoading(false)
      }
      return next
    } catch (e) {
      if (mine === turn.current) {
        setProblem(gitProblem(e))
        setLoading(false)
      }
      return undefined
    }
  }, [source])
  useFocusEffect(
    useCallback(() => {
      void read()
    }, [read]),
  )
  return {
    status,
    loading,
    problem,
    busy,
    reload: () => {
      setProblem('')
      void read()
    },
    run: async (action) => {
      if (!source) return undefined
      setBusy(action.op)
      setProblem('')
      try {
        const result = await source.act(action)
        return { result, status: await read() }
      } catch (e) {
        // A request that got no reply may have been handled.
        const lost = e instanceof RequestFailed && e.reason === 'unreachable'
        const why = lost ? t('changes.unknown') : gitProblem(e)
        // The outcome may be unknown, so show the current state again.
        await read()
        setProblem(why)
        return undefined
      } finally {
        setBusy(undefined)
      }
    },
  }
}
