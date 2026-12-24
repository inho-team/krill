import type { GitAction, GitActionResult, GitStatus } from '@pitter/protocol'
import { useFocusEffect } from 'expo-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import { git, RequestFailed, type Git } from '../connection/api'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'

/** 이 워크트리의 git에 닿는 길. 등록이 풀리면 없다. */
export function useGit(hostId: string, worktreeId: string): Git | undefined {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  return useMemo(() => (c ? git(fetch, c, { hostId, worktreeId }) : undefined), [c, hostId, worktreeId])
}

/** git 요청이 실패한 까닭. */
export function gitProblem(e: unknown): string {
  if (!(e instanceof RequestFailed)) throw e
  if (e.code === 'outcome_unknown') return t('changes.unknown')
  if (e.reason === 'unreachable') return t('changes.offline')
  return t('changes.failed', { detail: e.detail ?? '' }).trim()
}

export type Changes = {
  status: GitStatus | undefined
  /** 처음 읽는 중이다. */
  loading: boolean
  problem: string
  reload(): void
  /** 동작을 보내고 상태를 다시 읽는다. 실패하면 까닭을 problem에 두고 undefined를 준다. */
  run(action: GitAction): Promise<{ result: GitActionResult; status: GitStatus | undefined } | undefined>
  /** 지금 보내는 동작. */
  busy: GitAction['op'] | undefined
}

/** 변경 상태를 읽고 동작을 보낸다. 화면으로 돌아올 때마다 다시 읽는다. */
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
      // 늦게 온 옛 답은 버린다.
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
        // 답을 받지 못한 요청은 처리됐을 수도 있다.
        const lost = e instanceof RequestFailed && e.reason === 'unreachable'
        const why = lost ? t('changes.unknown') : gitProblem(e)
        // 됐는지 모를 수 있으니 지금 상태를 다시 보인다.
        await read()
        setProblem(why)
        return undefined
      } finally {
        setBusy(undefined)
      }
    },
  }
}
