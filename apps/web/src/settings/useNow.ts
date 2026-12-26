import { useEffect, useState } from 'react'

/** The current time (ms). Redraws every everyMs. Used to avoid calling Date.now() during render. */
export function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(id)
  }, [everyMs])
  return now
}
