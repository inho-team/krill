import { useEffect, useState } from 'react'

/** 지난 시간 표시를 위해 30초마다 바뀌는 지금 시각. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}
