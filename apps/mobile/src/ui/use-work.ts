import { useState } from 'react'
import { RequestFailed } from '../connection/api'
import { unlock } from '../state/admin'

type AdminWork = (token: string) => Promise<void>

/** 누른 일의 진행과 오류. admin으로 부르면 관리 잠금을 먼저 확인하고, 잠겨 있으면 PIN을 받은 뒤에 한다. */
export function useWork(say: (e: unknown) => string) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [waiting, setWaiting] = useState<{ work: AdminWork }>()
  const run = async (work: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setProblem('')
    try {
      await work()
    } catch (e) {
      setProblem(say(e))
    } finally {
      setBusy(false)
    }
  }
  const admin = async (work: AdminWork) => {
    const token = unlock.token()
    setProblem('')
    if (!token) return setWaiting({ work })
    setWaiting(undefined)
    await run(async () => {
      try {
        await work(token)
      } catch (e) {
        // 컴퓨터가 잠금을 다시 걸었다. PIN을 다시 묻는다.
        if (!(e instanceof RequestFailed) || e.code !== 'locked') throw e
        unlock.clear()
        setWaiting({ work })
      }
    })
  }
  return {
    busy,
    problem,
    run: (work: () => Promise<void>) => void run(work),
    admin: (work: AdminWork) => void admin(work),
    /** PIN을 기다리는 일이 있다. */
    locked: !!waiting,
    unlocked: () => waiting && void admin(waiting.work),
    giveUp: () => setWaiting(undefined),
  }
}
export type Act = ReturnType<typeof useWork>
