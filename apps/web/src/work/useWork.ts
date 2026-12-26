import type { WorkCard } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'

/** 보는 동안만 카드를 받는다. 처음 받기 전에는 undefined다. 다시 연결되면 on이 바뀌어 새로 켠다. */
export function useWork(client: PitterClient, on: boolean): WorkCard[] | undefined {
  const [cards, setCards] = useState<WorkCard[]>()
  useEffect(() => {
    if (!on) return
    const off = client.onMessage((m) => m.type === 'work.changed' && setCards(m.cards))
    client.send({ v: 1, type: 'work.watch', on: true })
    return () => {
      off()
      client.send({ v: 1, type: 'work.watch', on: false })
    }
  }, [client, on])
  return cards
}

/** 시간이 지나면 달라지는 글을 다시 그린다. */
export function useNow(everyMs: number): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(timer)
  }, [everyMs])
  return now
}
