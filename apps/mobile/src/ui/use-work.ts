import { useState } from 'react'
import { RequestFailed } from '../connection/api'
import { unlock } from '../state/admin'

type AdminWork = (token: string) => Promise<void>

/** The progress and error of an action. When called with admin, it checks the admin lock first and, if locked, runs after getting the PIN. */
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
        // The computer locked again. Ask for the PIN again.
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
    /** An action is waiting for the PIN. */
    locked: !!waiting,
    unlocked: () => waiting && void admin(waiting.work),
    giveUp: () => setWaiting(undefined),
  }
}
export type Act = ReturnType<typeof useWork>
