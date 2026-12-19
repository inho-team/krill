import { useEffect, useState } from 'react'

/** 지금 시각(ms). everyMs마다 다시 그린다. 렌더 중 Date.now()를 부르지 않으려고 쓴다. */
export function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(id)
  }, [everyMs])
  return now
}
